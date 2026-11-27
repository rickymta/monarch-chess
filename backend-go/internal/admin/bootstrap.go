package admin

import (
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"log/slog"
	"math/big"
	"time"

	"connectrpc.com/connect"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"monarch/backend/internal/account"
	"monarch/backend/internal/apperr"
	"monarch/backend/internal/auth"
	"monarch/backend/internal/store"
)

const roleAdmin = "admin"

// passwordAlphabet omits look-alike characters (0/O, 1/l/I).
const passwordAlphabet = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789!@#$%^*-_"

// GeneratePassword returns a 20-character random password.
func GeneratePassword() string {
	out := make([]byte, 20)
	max := big.NewInt(int64(len(passwordAlphabet)))
	for i := range out {
		n, err := rand.Int(rand.Reader, max)
		if err != nil {
			panic(err) // crypto/rand failure is unrecoverable
		}
		out[i] = passwordAlphabet[n.Int64()]
	}
	return string(out)
}

// cliErr turns a Connect validation error into a plain error carrying only
// its user-facing message, suitable for CLI output.
func cliErr(err error) error {
	var ce *connect.Error
	if errors.As(err, &ce) {
		return errors.New(ce.Message())
	}
	return err
}

// CreateAdmin creates an admin user whose email counts as verified.
func CreateAdmin(ctx context.Context, q *store.Queries, email, name, password string) (store.User, error) {
	email, err := account.NormalizeEmail(email)
	if err != nil {
		return store.User{}, cliErr(err)
	}
	name, err = account.NormalizeDisplayName(name)
	if err != nil {
		return store.User{}, cliErr(err)
	}
	if err := account.ValidatePassword(password); err != nil {
		return store.User{}, cliErr(err)
	}
	hash, err := auth.HashPassword(password)
	if err != nil {
		return store.User{}, fmt.Errorf("hash password: %w", err)
	}
	id, err := uuid.NewV7()
	if err != nil {
		return store.User{}, err
	}
	u, err := q.CreateUser(ctx, store.CreateUserParams{
		ID:           pgtype.UUID{Bytes: id, Valid: true},
		Email:        email,
		PasswordHash: pgtype.Text{String: hash, Valid: true},
		DisplayName:  name,
		Role:         roleAdmin,
		Avatar:       "pawn",
	})
	if err != nil {
		mapped := apperr.FromDB(err)
		var ce *connect.Error
		if errors.As(mapped, &ce) && ce.Code() == connect.CodeAlreadyExists {
			return store.User{}, fmt.Errorf("%s Nếu muốn nâng quyền tài khoản đó, dùng: admin promote --email %s", ce.Message(), email)
		}
		return store.User{}, cliErr(mapped)
	}
	if err := q.MarkEmailVerified(ctx, store.MarkEmailVerifiedParams{
		At: pgtype.Timestamptz{Time: time.Now().UTC(), Valid: true}, ID: u.ID,
	}); err != nil {
		return store.User{}, fmt.Errorf("mark email verified: %w", err)
	}
	return q.GetUserByID(ctx, u.ID)
}

// Promote sets an existing user's role to admin.
func Promote(ctx context.Context, q *store.Queries, email string) error {
	email, err := account.NormalizeEmail(email)
	if err != nil {
		return cliErr(err)
	}
	u, err := q.GetUserByEmail(ctx, email)
	if errors.Is(err, pgx.ErrNoRows) {
		return fmt.Errorf("không tìm thấy người dùng có email %s", email)
	}
	if err != nil {
		return fmt.Errorf("get user: %w", err)
	}
	if u.DeletedAt.Valid {
		return fmt.Errorf("tài khoản %s đã bị xoá, hãy khôi phục trước khi nâng quyền", email)
	}
	return q.SetUserRole(ctx, store.SetUserRoleParams{Role: roleAdmin, ID: u.ID, Now: pgtype.Timestamptz{Time: time.Now().UTC(), Valid: true}})
}

// BootstrapFromEnv promotes the user with the given email to admin when the
// system has no admin yet. A missing user is logged, never created, so no
// password has to live in the environment.
func BootstrapFromEnv(ctx context.Context, q *store.Queries, email string, log *slog.Logger) error {
	if email == "" {
		return nil
	}
	n, err := q.CountAdmins(ctx)
	if err != nil {
		return fmt.Errorf("count admins: %w", err)
	}
	if n > 0 {
		return nil
	}
	norm, err := account.NormalizeEmail(email)
	if err != nil {
		log.Warn("BOOTSTRAP_ADMIN_EMAIL is not a valid email; skipping", "email", email)
		return nil
	}
	u, err := q.GetUserByEmail(ctx, norm)
	if errors.Is(err, pgx.ErrNoRows) {
		log.Warn("BOOTSTRAP_ADMIN_EMAIL user does not exist yet; register first or run `admin create`", "email", norm)
		return nil
	}
	if err != nil {
		return fmt.Errorf("get user: %w", err)
	}
	if u.DeletedAt.Valid {
		log.Warn("BOOTSTRAP_ADMIN_EMAIL user is soft-deleted; skipping", "email", norm)
		return nil
	}
	if !u.EmailVerifiedAt.Valid {
		// Registration is open, so anyone could claim the configured address
		// before its owner does; only a verified mailbox proves ownership.
		log.Warn("BOOTSTRAP_ADMIN_EMAIL user has not verified the email yet (email chưa xác minh); skipping", "email", norm)
		return nil
	}
	if err := q.SetUserRole(ctx, store.SetUserRoleParams{Role: roleAdmin, ID: u.ID, Now: pgtype.Timestamptz{Time: time.Now().UTC(), Valid: true}}); err != nil {
		return fmt.Errorf("promote: %w", err)
	}
	log.Info("bootstrap admin promoted", "email", norm)
	return nil
}
