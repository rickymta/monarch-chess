// Package apperr builds the Connect errors returned to clients. All messages
// are user-facing Vietnamese text; internal causes are only logged.
package apperr

import (
	"errors"
	"fmt"
	"log/slog"
	"math"
	"time"
	_ "time/tzdata" // embed tzdata: distroless/static images ship none

	"connectrpc.com/connect"
	"github.com/jackc/pgx/v5/pgconn"
)

// User-facing messages shared across services.
const (
	MsgEmailTaken     = "Email này đã được đăng ký."
	MsgNameTaken      = "Tên hiển thị đã có người dùng."
	MsgBadCredentials = "Email hoặc mật khẩu không đúng."
	MsgLoginRequired  = "Bạn cần đăng nhập."
	MsgBadLink        = "Liên kết đã hết hạn hoặc không hợp lệ."
	MsgBadOrigin      = "Nguồn yêu cầu không hợp lệ."
	MsgInvalidInput   = "Dữ liệu gửi lên không hợp lệ."
	MsgPlayerNotFound = "Không tìm thấy người chơi."
	MsgInternal       = "Máy chủ chưa thể xử lý yêu cầu. Vui lòng thử lại."

	MsgCannotReportSelf = "Bạn không thể báo cáo chính mình."
	MsgNotInGame        = "Người này không chơi trong ván đó."
	MsgAlreadyReported  = "Bạn đã báo cáo người này, quản trị viên đang xem xét."
	MsgReportNotFound   = "Không tìm thấy báo cáo."
	MsgReportHandled    = "Báo cáo này đã được xử lý."

	MsgItemNotFound        = "Không tìm thấy vật phẩm."
	MsgItemOwned           = "Bạn đã sở hữu vật phẩm này."
	MsgNotEnoughPoints     = "Bạn không đủ điểm để mua vật phẩm này."
	MsgItemNotOwned        = "Bạn chưa sở hữu vật phẩm này."
	MsgItemWrongKind       = "Vật phẩm không đúng loại."
	MsgRewardOnly          = "Vật phẩm này chỉ có được qua phần thưởng."
	MsgDefaultItemRequired = "Không thể tắt vật phẩm mặc định."

	MsgOutboxNotFound  = "Không tìm thấy dòng outbox."
	MsgOutboxProcessed = "Dòng này đã được xử lý."
	MsgOutboxNotFailed = "Dòng này chưa lỗi, worker vẫn đang thử lại."

	MsgUnlimitedCasual = "Ván không giới hạn thời gian luôn là ván thường."
	MsgBadTimeControl  = "Thể thức thời gian không hợp lệ."
	MsgHasActiveGame   = "Bạn đang có một ván chưa kết thúc."
	MsgRoomNotFound    = "Không tìm thấy phòng hoặc phòng đã bắt đầu."
	MsgOwnRoom         = "Bạn không thể vào phòng của chính mình."
	MsgGameNotFound    = "Không tìm thấy ván đấu."
	MsgGameNotActive   = "Ván đấu không còn diễn ra."
	MsgNotAPlayer      = "Bạn không phải người chơi trong ván này."
	MsgNotYourTurn     = "Chưa đến lượt bạn."
	MsgStalePosition   = "Thế cờ đã thay đổi, vui lòng tải lại ván."
	MsgFlagged         = "Bạn đã hết giờ."
	MsgIllegalMove     = "Nước đi không hợp lệ."

	MsgUseAbort           = "Ván chưa bắt đầu, hãy dùng Huỷ ván."
	MsgDrawAlreadyOffered = "Bạn đã gửi lời mời hòa."
	MsgNoDrawOffer        = "Không có lời mời hòa nào."
	MsgCannotAbort        = "Không thể huỷ ván khi bạn đã đi nước."
	MsgCannotAnnul        = "Chỉ annul được ván đã kết thúc và chưa bị annul."

	MsgStaffOnly = "Tài khoản này không có quyền vào trang quản trị."

	MsgForbidden = "Bạn không có quyền thực hiện thao tác này."

	MsgCannotActOnSelf = "Bạn không thể thao tác với tài khoản của chính mình."
	MsgBanUntilPast    = "Thời hạn khoá phải ở tương lai."
	MsgNotBanned       = "Người này không bị khoá."
	MsgStatsRange      = "Khoảng thời gian không hợp lệ (tối đa 366 ngày)."
	MsgBalanceNegative = "Số dư không đủ để trừ."
	MsgLastAdmin       = "Không thể hạ vai trò của admin cuối cùng."
	MsgAlreadyDeleted  = "Tài khoản này đã bị xoá."
	MsgNotDeleted      = "Tài khoản này chưa bị xoá."
	MsgTargetDeleted   = "Tài khoản này đã bị xoá, hãy khôi phục trước khi thao tác."

	// MsgSettingInvalidFmt rejects a settings update; the argument is the key.
	MsgSettingInvalidFmt = "Cài đặt %q không hợp lệ."

	MsgMaintenance = "Hệ thống đang bảo trì, tạm thời chưa thể bắt đầu ván mới."

	// MsgSeasonStartedFmt announces a new season; the argument is the season id.
	MsgSeasonStartedFmt = "Mùa %s đã bắt đầu."

	MsgChatEmpty           = "Tin nhắn không được để trống."
	MsgChatTooLong         = "Tin nhắn dài quá 200 ký tự."
	MsgChatNotAllowed      = "Bạn không thể gửi tin vào kênh này."
	MsgChatMessageNotFound = "Không tìm thấy tin nhắn."
	MsgChatAlreadyDeleted  = "Tin nhắn này đã bị xoá."
	MsgChatNotMuted        = "Người này không bị cấm chat."
	MsgChatReportTarget    = "Tin nhắn này không phải của người bị báo cáo."
	// MsgChatMutedFmt is the muted-sender error; the argument is the end time
	// in Vietnam time ("15:04 02/01/2006").
	MsgChatMutedFmt = "Bạn đang bị cấm chat đến %s."
)

// Permanent is the time.Time representation of a permanent ban
// (Postgres banned_until = 'infinity'). Callers scanning a pgtype.Timestamptz
// with InfinityModifier == pgtype.Infinity must map it to this value.
var Permanent = time.Date(9999, 12, 31, 23, 59, 59, 0, time.UTC)

// IsPermanent reports whether t denotes a permanent ban: any instant in
// year 9999 or later (Permanent is the canonical value).
func IsPermanent(t time.Time) bool { return t.UTC().Year() >= 9999 }

var vnLoc = mustLoc("Asia/Ho_Chi_Minh")

func mustLoc(name string) *time.Location {
	l, err := time.LoadLocation(name)
	if err != nil {
		return time.FixedZone("ICT", 7*3600)
	}
	return l
}

// New returns a Connect error with a user-facing message and no wrapped cause.
func New(code connect.Code, msg string) *connect.Error {
	return connect.NewError(code, errors.New(msg))
}

// Banned reports a banned account; see IsPermanent for permanent bans.
func Banned(until time.Time, reason string) *connect.Error {
	if IsPermanent(until) {
		return New(connect.CodePermissionDenied, fmt.Sprintf("Tài khoản đã bị khoá vĩnh viễn. Lý do: %s", reason))
	}
	return New(connect.CodePermissionDenied, fmt.Sprintf(
		"Tài khoản đã bị khoá đến %s (giờ Việt Nam). Lý do: %s", until.In(vnLoc).Format("02/01/2006 15:04"), reason))
}

// RateLimited reports a throttled caller; seconds are rounded up, minimum 1.
func RateLimited(retry time.Duration) *connect.Error {
	n := int(math.Ceil(retry.Seconds()))
	if n < 1 {
		n = 1
	}
	return New(connect.CodeResourceExhausted, fmt.Sprintf("Bạn thao tác quá nhanh. Vui lòng thử lại sau %d giây.", n))
}

// FromDB maps a database error to a client error. Known unique violations
// become AlreadyExists; everything else is logged and returned as Internal.
func FromDB(err error) error {
	var pg *pgconn.PgError
	if errors.As(err, &pg) && pg.Code == "23505" {
		switch pg.ConstraintName {
		case "users_email_key":
			return New(connect.CodeAlreadyExists, MsgEmailTaken)
		case "users_display_name_key":
			return New(connect.CodeAlreadyExists, MsgNameTaken)
		}
	}
	slog.Error("database error", "err", err)
	return New(connect.CodeInternal, MsgInternal)
}
