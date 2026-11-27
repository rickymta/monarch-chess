package admin

import (
	"bytes"
	"context"
	"errors"
	"time"

	"connectrpc.com/connect"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/internal/apperr"
	"monarch/backend/internal/audit"
	"monarch/backend/internal/leaderboard"
	"monarch/backend/internal/points"
	"monarch/backend/internal/principal"
	"monarch/backend/internal/rating"
	"monarch/backend/internal/realtime"
	"monarch/backend/internal/store"
)

const (
	maxAdjustPoints = 1_000_000
	// sideEffectTimeout bounds the post-commit publish/disconnect/dequeue work.
	sideEffectTimeout = 5 * time.Second
)

func roleRank(r principal.Role) int {
	switch r {
	case principal.RoleAdmin:
		return 2
	case principal.RoleModerator:
		return 1
	}
	return 0
}

// canActOn applies the staff hierarchy: nobody acts on themselves, and only on
// users whose role is strictly lower than their own.
func canActOn(actor principal.Principal, target store.User) error {
	if target.ID.Bytes == actor.UserID {
		return apperr.New(connect.CodeFailedPrecondition, apperr.MsgCannotActOnSelf)
	}
	if roleRank(principal.Role(target.Role)) >= roleRank(actor.Role) {
		return apperr.New(connect.CodePermissionDenied, apperr.MsgForbidden)
	}
	return nil
}

func tsPG(t time.Time) pgtype.Timestamptz { return pgtype.Timestamptz{Time: t.UTC(), Valid: true} }

func notFound() error { return apperr.New(connect.CodeNotFound, apperr.MsgPlayerNotFound) }

// actor returns the calling principal or Unauthenticated.
func actor(ctx context.Context) (principal.Principal, error) {
	p, ok := principal.From(ctx)
	if !ok {
		return p, apperr.New(connect.CodeUnauthenticated, apperr.MsgLoginRequired)
	}
	return p, nil
}

// lockTarget parses id and locks the user's row; a missing user is NotFound
// and a soft-deleted one is FailedPrecondition (only Delete/Restore may touch it).
func (s *UserService) lockTarget(ctx context.Context, q *store.Queries, id string) (store.User, error) {
	u, err := s.lockTargetAny(ctx, q, id)
	if err != nil {
		return store.User{}, err
	}
	if u.DeletedAt.Valid {
		return store.User{}, apperr.New(connect.CodeFailedPrecondition, apperr.MsgTargetDeleted)
	}
	return u, nil
}

// lockTargetAny is lockTarget without the soft-delete check.
func (s *UserService) lockTargetAny(ctx context.Context, q *store.Queries, id string) (store.User, error) {
	uid, err := uuid.Parse(id)
	if err != nil {
		return store.User{}, notFound()
	}
	u, err := q.LockUserRow(ctx, pgUUID(uid))
	if errors.Is(err, pgx.ErrNoRows) {
		return store.User{}, notFound()
	}
	if err != nil {
		return store.User{}, s.internal(err)
	}
	return u, nil
}

// inTx runs fn in a transaction. Connect errors from fn pass through; anything
// else is logged and reported as an internal error.
func (s *UserService) inTx(ctx context.Context, fn func(q *store.Queries) error) error {
	tx, err := s.d.Pool.Begin(ctx)
	if err != nil {
		return s.internal(err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if err := fn(store.New(tx)); err != nil {
		var ce *connect.Error
		if errors.As(err, &ce) {
			return err
		}
		return s.internal(err)
	}
	if err := tx.Commit(ctx); err != nil {
		return s.internal(err)
	}
	return nil
}

// afterCommit runs best-effort side effects with a detached, bounded context;
// failures are logged only.
func (s *UserService) afterCommit(ctx context.Context, what string, fn func(ctx context.Context) error) {
	bg, cancel := context.WithTimeout(context.WithoutCancel(ctx), sideEffectTimeout)
	defer cancel()
	if err := fn(bg); err != nil {
		s.d.Log.Error("admin user side effect", "what", what, "err", err)
	}
}

// dropLeaderboardCache makes a delete/restore visible on the public
// leaderboards at once instead of after the cache TTL.
func (s *UserService) dropLeaderboardCache(ctx context.Context) {
	s.afterCommit(ctx, "leaderboard cache", func(c context.Context) error {
		return leaderboard.InvalidateCache(c, s.d.Redis)
	})
}

func (s *UserService) disconnect(ctx context.Context, id uuid.UUID) {
	if s.d.Bus == nil {
		return
	}
	s.afterCommit(ctx, "disconnect", func(c context.Context) error { return s.d.Bus.DisconnectUser(c, id) })
}

// view reloads the user inside the transaction and maps it for the response.
func (s *UserService) view(ctx context.Context, q *store.Queries, id pgtype.UUID, now time.Time) (*monarchv1.AdminUser, error) {
	u, err := q.GetUserByID(ctx, id)
	if err != nil {
		return nil, err
	}
	out, err := toAdminUsers(ctx, q, []store.User{u}, now)
	if err != nil {
		return nil, err
	}
	return out[0], nil
}

type banState struct {
	BannedUntil *string `json:"banned_until"`
	BanReason   *string `json:"ban_reason"`
}

func banStateOf(u store.User) banState {
	var st banState
	if u.BannedUntil.Valid {
		v := "infinity"
		if u.BannedUntil.InfinityModifier == pgtype.Finite {
			v = u.BannedUntil.Time.UTC().Format(time.RFC3339)
		}
		st.BannedUntil = &v
	}
	if u.BanReason.Valid {
		st.BanReason = &u.BanReason.String
	}
	return st
}

// BanUser bans a user until a deadline or permanently, ends their sessions and
// removes them from realtime and the matchmaking queue.
func (s *UserService) BanUser(ctx context.Context, req *connect.Request[monarchv1.BanUserRequest]) (*connect.Response[monarchv1.BanUserResponse], error) {
	p, err := actor(ctx)
	if err != nil {
		return nil, err
	}
	m := req.Msg
	now := s.d.Now()
	until := pgtype.Timestamptz{InfinityModifier: pgtype.Infinity, Valid: true}
	if !m.Permanent {
		if m.Until == nil || !m.Until.AsTime().After(now) {
			return nil, apperr.New(connect.CodeInvalidArgument, apperr.MsgBanUntilPast)
		}
		until = tsPG(m.Until.AsTime())
	}
	var (
		out    *monarchv1.AdminUser
		target uuid.UUID
	)
	err = s.inTx(ctx, func(q *store.Queries) error {
		u, err := s.lockTarget(ctx, q, m.UserId)
		if err != nil {
			return err
		}
		if err := canActOn(p, u); err != nil {
			return err
		}
		target = u.ID.Bytes
		banID, err := uuid.NewV7()
		if err != nil {
			return err
		}
		if err := q.InsertBan(ctx, store.InsertBanParams{
			ID: pgUUID(banID), UserID: u.ID, BannedBy: pgUUID(p.UserID), Reason: m.Reason, Until: until, Now: tsPG(now),
		}); err != nil {
			return err
		}
		if err := q.SetUserBan(ctx, store.SetUserBanParams{
			ID: u.ID, BannedUntil: until, BanReason: pgtype.Text{String: m.Reason, Valid: true}, Now: tsPG(now),
		}); err != nil {
			return err
		}
		if _, err := q.RevokeAllUserSessions(ctx, store.RevokeAllUserSessionsParams{UserID: u.ID, At: tsPG(now), Now: tsPG(now)}); err != nil {
			return err
		}
		after := banState{BannedUntil: new(string), BanReason: &m.Reason}
		*after.BannedUntil = "infinity"
		if !m.Permanent {
			*after.BannedUntil = until.Time.Format(time.RFC3339)
		}
		if err := audit.Record(ctx, q, now, audit.Entry{
			Action: audit.ActionUserBan, TargetType: audit.TargetUser, TargetID: m.UserId,
			Before: banStateOf(u), After: after, Reason: m.Reason,
		}); err != nil {
			return err
		}
		out, err = s.view(ctx, q, u.ID, now)
		return err
	})
	if err != nil {
		return nil, err
	}

	if s.d.Bus != nil {
		s.afterCommit(ctx, "publish account_banned", func(c context.Context) error {
			return s.d.Bus.Publish(c, realtime.UserTopic(target), &monarchv1.ServerEvent{
				Payload: &monarchv1.ServerEvent_AccountBanned{AccountBanned: &monarchv1.AccountBanned{
					Reason: m.Reason, Until: out.BannedUntil,
				}},
			})
		})
	}
	s.disconnect(ctx, target)
	if s.d.Queue != nil {
		s.afterCommit(ctx, "leave queue", func(c context.Context) error {
			_, err := s.d.Queue.Leave(c, target)
			return err
		})
	}
	return connect.NewResponse(&monarchv1.BanUserResponse{User: out}), nil
}

// UnbanUser lifts a ban in force.
func (s *UserService) UnbanUser(ctx context.Context, req *connect.Request[monarchv1.UnbanUserRequest]) (*connect.Response[monarchv1.UnbanUserResponse], error) {
	p, err := actor(ctx)
	if err != nil {
		return nil, err
	}
	m := req.Msg
	now := s.d.Now()
	var out *monarchv1.AdminUser
	err = s.inTx(ctx, func(q *store.Queries) error {
		u, err := s.lockTarget(ctx, q, m.UserId)
		if err != nil {
			return err
		}
		if err := canActOn(p, u); err != nil {
			return err
		}
		if untilProto(u.BannedUntil, now) == nil {
			return apperr.New(connect.CodeFailedPrecondition, apperr.MsgNotBanned)
		}
		if err := q.ClearUserBan(ctx, store.ClearUserBanParams{ID: u.ID, Now: tsPG(now)}); err != nil {
			return err
		}
		if _, err := q.LiftOpenBans(ctx, store.LiftOpenBansParams{
			UserID: u.ID, LiftedBy: pgUUID(p.UserID), LiftReason: pgtype.Text{String: m.Reason, Valid: true}, Now: tsPG(now),
		}); err != nil {
			return err
		}
		if err := audit.Record(ctx, q, now, audit.Entry{
			Action: audit.ActionUserUnban, TargetType: audit.TargetUser, TargetID: m.UserId,
			Before: banStateOf(u), After: banState{}, Reason: m.Reason,
		}); err != nil {
			return err
		}
		out, err = s.view(ctx, q, u.ID, now)
		return err
	})
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&monarchv1.UnbanUserResponse{User: out}), nil
}

// RevokeUserSessions ends every session of a user and closes their sockets.
func (s *UserService) RevokeUserSessions(ctx context.Context, req *connect.Request[monarchv1.RevokeUserSessionsRequest]) (*connect.Response[monarchv1.RevokeUserSessionsResponse], error) {
	p, err := actor(ctx)
	if err != nil {
		return nil, err
	}
	m := req.Msg
	now := s.d.Now()
	var (
		revoked int64
		target  uuid.UUID
	)
	err = s.inTx(ctx, func(q *store.Queries) error {
		u, err := s.lockTarget(ctx, q, m.UserId)
		if err != nil {
			return err
		}
		if err := canActOn(p, u); err != nil {
			return err
		}
		target = u.ID.Bytes
		revoked, err = q.RevokeAllUserSessions(ctx, store.RevokeAllUserSessionsParams{UserID: u.ID, At: tsPG(now), Now: tsPG(now)})
		if err != nil {
			return err
		}
		return audit.Record(ctx, q, now, audit.Entry{
			Action: audit.ActionUserRevokeSession, TargetType: audit.TargetUser, TargetID: m.UserId,
			After: map[string]int64{"revoked": revoked}, Reason: m.Reason,
		})
	})
	if err != nil {
		return nil, err
	}
	s.disconnect(ctx, target)
	return connect.NewResponse(&monarchv1.RevokeUserSessionsResponse{Revoked: uint32(revoked)}), nil
}

// AdjustPoints credits or debits a user's points through the ledger.
func (s *UserService) AdjustPoints(ctx context.Context, req *connect.Request[monarchv1.AdjustPointsRequest]) (*connect.Response[monarchv1.AdjustPointsResponse], error) {
	p, err := actor(ctx)
	if err != nil {
		return nil, err
	}
	m := req.Msg
	if m.Delta == 0 || m.Delta > maxAdjustPoints || m.Delta < -maxAdjustPoints {
		return nil, apperr.New(connect.CodeInvalidArgument, apperr.MsgInvalidInput)
	}
	now := s.d.Now()
	var (
		balance int64
		target  uuid.UUID
	)
	err = s.inTx(ctx, func(q *store.Queries) error {
		u, err := s.lockTarget(ctx, q, m.UserId)
		if err != nil {
			return err
		}
		// The balance is checked under the row lock so concurrent debits cannot overdraw.
		if u.Points+m.Delta < 0 {
			return apperr.New(connect.CodeFailedPrecondition, apperr.MsgBalanceNegative)
		}
		target = u.ID.Bytes
		balance, err = points.Apply(ctx, q, points.Entry{
			UserID: u.ID.Bytes, Delta: m.Delta, Reason: points.ReasonAdminAdjust, CreatedBy: &p.UserID, Now: now,
		})
		if err != nil {
			return err
		}
		return audit.Record(ctx, q, now, audit.Entry{
			Action: audit.ActionUserAdjustPoints, TargetType: audit.TargetUser, TargetID: m.UserId,
			Before: map[string]int64{"points": u.Points},
			After:  map[string]int64{"points": balance, "delta": m.Delta}, Reason: m.Reason,
		})
	})
	if err != nil {
		return nil, err
	}
	if s.d.Bus != nil {
		s.afterCommit(ctx, "publish points_changed", func(c context.Context) error {
			return s.d.Bus.Publish(c, realtime.UserTopic(target), &monarchv1.ServerEvent{
				Payload: &monarchv1.ServerEvent_PointsChanged{PointsChanged: &monarchv1.PointsChanged{
					Delta: m.Delta, Balance: balance, Reason: points.ReasonAdminAdjust,
				}},
			})
		})
	}
	return connect.NewResponse(&monarchv1.AdjustPointsResponse{Balance: balance}), nil
}

type ratingState struct {
	Category string `json:"category"`
	Rating   int32  `json:"rating"`
	Games    int32  `json:"games"`
}

// ResetRating puts one rating category back to the initial rating.
func (s *UserService) ResetRating(ctx context.Context, req *connect.Request[monarchv1.ResetRatingRequest]) (*connect.Response[monarchv1.ResetRatingResponse], error) {
	m := req.Msg
	cat, ok := rating.FromProto(m.Category)
	if !ok {
		return nil, apperr.New(connect.CodeInvalidArgument, apperr.MsgInvalidInput)
	}
	now := s.d.Now()
	var out *monarchv1.AdminUser
	err := s.inTx(ctx, func(q *store.Queries) error {
		u, err := s.lockTarget(ctx, q, m.UserId)
		if err != nil {
			return err
		}
		// Lock order: users, then ratings.
		if err := q.EnsureRating(ctx, store.EnsureRatingParams{UserID: u.ID, Category: string(cat), Now: tsPG(now)}); err != nil {
			return err
		}
		before, err := q.LockRating(ctx, store.LockRatingParams{UserID: u.ID, Category: string(cat)})
		if err != nil {
			return err
		}
		if before.Rating == rating.Initial && before.Games == 0 {
			// Nothing to change: no write, no audit.
			out, err = s.view(ctx, q, u.ID, now)
			return err
		}
		if err := q.ResetRating(ctx, store.ResetRatingParams{UserID: u.ID, Category: string(cat), Rating: rating.Initial, Now: tsPG(now)}); err != nil {
			return err
		}
		// Mark the games already counted in the old rating (under the ratings
		// lock), so annulling them later does not touch the reset rating.
		if err := q.SupersedeRatingChanges(ctx, store.SupersedeRatingChangesParams{UserID: u.ID, Category: string(cat), Now: tsPG(now)}); err != nil {
			return err
		}
		if err := audit.Record(ctx, q, now, audit.Entry{
			Action: audit.ActionUserResetRating, TargetType: audit.TargetUser, TargetID: m.UserId,
			Before: ratingState{string(cat), before.Rating, before.Games},
			After:  ratingState{string(cat), rating.Initial, 0}, Reason: m.Reason,
		}); err != nil {
			return err
		}
		out, err = s.view(ctx, q, u.ID, now)
		return err
	})
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&monarchv1.ResetRatingResponse{User: out}), nil
}

// VerifyUserEmail marks a user's email verified; an already verified user is
// returned unchanged and not audited.
func (s *UserService) VerifyUserEmail(ctx context.Context, req *connect.Request[monarchv1.VerifyUserEmailRequest]) (*connect.Response[monarchv1.VerifyUserEmailResponse], error) {
	m := req.Msg
	now := s.d.Now()
	var out *monarchv1.AdminUser
	err := s.inTx(ctx, func(q *store.Queries) error {
		u, err := s.lockTarget(ctx, q, m.UserId)
		if err != nil {
			return err
		}
		if !u.EmailVerifiedAt.Valid {
			if err := q.MarkEmailVerified(ctx, store.MarkEmailVerifiedParams{ID: u.ID, At: tsPG(now)}); err != nil {
				return err
			}
			if err := audit.Record(ctx, q, now, audit.Entry{
				Action: audit.ActionUserVerifyEmail, TargetType: audit.TargetUser, TargetID: m.UserId,
				Before: map[string]bool{"email_verified": false}, After: map[string]bool{"email_verified": true},
				Reason: m.Reason,
			}); err != nil {
				return err
			}
		}
		out, err = s.view(ctx, q, u.ID, now)
		return err
	})
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&monarchv1.VerifyUserEmailResponse{User: out}), nil
}

// SetUserRole changes a user's role. Only admins reach it, so the role
// hierarchy is not applied (an admin must be able to demote another admin);
// self-changes and removing the last admin are refused.
func (s *UserService) SetUserRole(ctx context.Context, req *connect.Request[monarchv1.SetUserRoleRequest]) (*connect.Response[monarchv1.SetUserRoleResponse], error) {
	p, err := actor(ctx)
	if err != nil {
		return nil, err
	}
	m := req.Msg
	newRole, ok := roleText(m.Role)
	if !ok {
		return nil, apperr.New(connect.CodeInvalidArgument, apperr.MsgInvalidInput)
	}
	uid, err := uuid.Parse(m.UserId)
	if err != nil {
		return nil, notFound()
	}
	if _, err := s.d.Queries.GetUserByID(ctx, pgUUID(uid)); errors.Is(err, pgx.ErrNoRows) {
		return nil, notFound()
	} else if err != nil {
		return nil, s.internal(err)
	}
	if uid == p.UserID {
		return nil, apperr.New(connect.CodeFailedPrecondition, apperr.MsgCannotActOnSelf)
	}
	now := s.d.Now()
	var (
		out     *monarchv1.AdminUser
		changed bool
	)
	err = s.inTx(ctx, func(q *store.Queries) error {
		// Lock the actor and the target in id order so two admins demoting each
		// other cannot both pass the last-admin check.
		ids := []uuid.UUID{p.UserID, uid}
		if bytes.Compare(uid[:], p.UserID[:]) < 0 {
			ids[0], ids[1] = ids[1], ids[0]
		}
		locked := map[uuid.UUID]store.User{}
		for _, id := range ids {
			u, err := q.LockUserRow(ctx, pgUUID(id))
			if errors.Is(err, pgx.ErrNoRows) {
				return notFound()
			}
			if err != nil {
				return err
			}
			locked[id] = u
		}
		if principal.Role(locked[p.UserID].Role) != principal.RoleAdmin {
			return apperr.New(connect.CodePermissionDenied, apperr.MsgForbidden)
		}
		u := locked[uid]
		if u.DeletedAt.Valid {
			return apperr.New(connect.CodeFailedPrecondition, apperr.MsgTargetDeleted)
		}
		if u.Role != newRole {
			if u.Role == string(principal.RoleAdmin) {
				n, err := q.CountAdmins(ctx)
				if err != nil {
					return err
				}
				if n <= 1 {
					return apperr.New(connect.CodeFailedPrecondition, apperr.MsgLastAdmin)
				}
			}
			if err := q.SetUserRole(ctx, store.SetUserRoleParams{ID: u.ID, Role: newRole, Now: tsPG(now)}); err != nil {
				return err
			}
			if err := audit.Record(ctx, q, now, audit.Entry{
				Action: audit.ActionUserSetRole, TargetType: audit.TargetUser, TargetID: m.UserId,
				Before: map[string]string{"role": u.Role}, After: map[string]string{"role": newRole}, Reason: m.Reason,
			}); err != nil {
				return err
			}
			changed = true
		}
		var err error
		out, err = s.view(ctx, q, u.ID, now)
		return err
	})
	if err != nil {
		return nil, err
	}
	if changed {
		s.disconnect(ctx, uid)
	}
	return connect.NewResponse(&monarchv1.SetUserRoleResponse{User: out}), nil
}

type deletedState struct {
	DeletedAt *string `json:"deleted_at"`
}

func deletedStateOf(u store.User) deletedState {
	if !u.DeletedAt.Valid {
		return deletedState{}
	}
	v := u.DeletedAt.Time.UTC().Format(time.RFC3339)
	return deletedState{DeletedAt: &v}
}

// DeleteUser soft-deletes an account: it is hidden from the public side,
// cannot sign in, loses every session and socket and leaves the matchmaking
// queue. Same hierarchy as banning: not yourself, only a strictly lower role.
//
// Lock order: the user row first, then the user's waiting games rows taken with
// FOR NO KEY UPDATE SKIP LOCKED. The rest of the code locks games before users,
// so this call never waits for a games row: a room being joined, aborted or
// swept at the same moment is skipped (it stays and is handled by that flow).
func (s *UserService) DeleteUser(ctx context.Context, req *connect.Request[monarchv1.DeleteUserRequest]) (*connect.Response[monarchv1.DeleteUserResponse], error) {
	p, err := actor(ctx)
	if err != nil {
		return nil, err
	}
	m := req.Msg
	now := s.d.Now()
	var (
		out    *monarchv1.AdminUser
		target uuid.UUID
	)
	err = s.inTx(ctx, func(q *store.Queries) error {
		u, err := s.lockTargetAny(ctx, q, m.UserId)
		if err != nil {
			return err
		}
		if err := canActOn(p, u); err != nil {
			return err
		}
		if u.DeletedAt.Valid {
			return apperr.New(connect.CodeFailedPrecondition, apperr.MsgAlreadyDeleted)
		}
		target = u.ID.Bytes
		if err := q.SoftDeleteUser(ctx, store.SoftDeleteUserParams{ID: u.ID, Now: tsPG(now)}); err != nil {
			return err
		}
		if _, err := q.RevokeAllUserSessions(ctx, store.RevokeAllUserSessionsParams{UserID: u.ID, At: tsPG(now), Now: tsPG(now)}); err != nil {
			return err
		}
		// Their open (waiting) rooms disappear so nobody can join a ghost.
		// Games rows are locked without waiting (SKIP LOCKED) so this user->games
		// order cannot deadlock with the games->users order used elsewhere.
		locked, err := q.LockWaitingRoomsByCreator(ctx, u.ID)
		if err != nil {
			return err
		}
		rooms, err := q.AbortWaitingRooms(ctx, store.AbortWaitingRoomsParams{Ids: locked, Now: tsPG(now)})
		if err != nil {
			return err
		}
		for _, id := range rooms {
			if u.CurrentGameID == id {
				if err := q.SetUserCurrentGame(ctx, store.SetUserCurrentGameParams{ID: u.ID}); err != nil {
					return err
				}
			}
		}
		after := deletedStateOf(store.User{DeletedAt: tsPG(now)})
		if err := audit.Record(ctx, q, now, audit.Entry{
			Action: audit.ActionUserDelete, TargetType: audit.TargetUser, TargetID: m.UserId,
			Before: deletedStateOf(u), After: after, Reason: m.Reason,
		}); err != nil {
			return err
		}
		out, err = s.view(ctx, q, u.ID, now)
		return err
	})
	if err != nil {
		return nil, err
	}
	s.disconnect(ctx, target)
	if s.d.Queue != nil {
		s.afterCommit(ctx, "leave queue", func(c context.Context) error {
			_, err := s.d.Queue.Leave(c, target)
			return err
		})
	}
	s.dropLeaderboardCache(ctx)
	return connect.NewResponse(&monarchv1.DeleteUserResponse{User: out}), nil
}

// RestoreUser undoes a soft delete. Sessions ended by the delete stay ended:
// the user signs in again.
func (s *UserService) RestoreUser(ctx context.Context, req *connect.Request[monarchv1.RestoreUserRequest]) (*connect.Response[monarchv1.RestoreUserResponse], error) {
	p, err := actor(ctx)
	if err != nil {
		return nil, err
	}
	m := req.Msg
	now := s.d.Now()
	var out *monarchv1.AdminUser
	err = s.inTx(ctx, func(q *store.Queries) error {
		u, err := s.lockTargetAny(ctx, q, m.UserId)
		if err != nil {
			return err
		}
		if err := canActOn(p, u); err != nil {
			return err
		}
		if !u.DeletedAt.Valid {
			return apperr.New(connect.CodeFailedPrecondition, apperr.MsgNotDeleted)
		}
		if err := q.RestoreDeletedUser(ctx, store.RestoreDeletedUserParams{ID: u.ID, Now: tsPG(now)}); err != nil {
			return err
		}
		if err := audit.Record(ctx, q, now, audit.Entry{
			Action: audit.ActionUserRestore, TargetType: audit.TargetUser, TargetID: m.UserId,
			Before: deletedStateOf(u), After: deletedState{}, Reason: m.Reason,
		}); err != nil {
			return err
		}
		out, err = s.view(ctx, q, u.ID, now)
		return err
	})
	if err != nil {
		return nil, err
	}
	s.dropLeaderboardCache(ctx)
	return connect.NewResponse(&monarchv1.RestoreUserResponse{User: out}), nil
}
