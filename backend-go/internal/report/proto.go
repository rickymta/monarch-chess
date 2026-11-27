package report

import (
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"
	"google.golang.org/protobuf/types/known/timestamppb"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/internal/store"
)

// reasonProto is the inverse of reasonText.
var reasonProto = func() map[string]monarchv1.ReportReason {
	m := make(map[string]monarchv1.ReportReason, len(reasonText))
	for k, v := range reasonText {
		m[v] = k
	}
	return m
}()

var statusProto = map[string]monarchv1.ReportStatus{
	"open":      monarchv1.ReportStatus_REPORT_STATUS_OPEN,
	"resolved":  monarchv1.ReportStatus_REPORT_STATUS_RESOLVED,
	"dismissed": monarchv1.ReportStatus_REPORT_STATUS_DISMISSED,
}

func tsProto(t pgtype.Timestamptz) *timestamppb.Timestamp {
	if !t.Valid || t.InfinityModifier != pgtype.Finite {
		return nil
	}
	return timestamppb.New(t.Time)
}

// ReportProto maps a report row to its API form. names resolves the reporter,
// target and handler; ids missing from it yield nil summaries.
func ReportProto(r store.Report, names map[pgtype.UUID]*monarchv1.UserSummary) *monarchv1.Report {
	out := &monarchv1.Report{
		Id:        uuid.UUID(r.ID.Bytes).String(),
		Reporter:  names[r.ReporterID],
		Target:    names[r.TargetID],
		Reason:    reasonProto[r.Reason],
		Details:   r.Details,
		Status:    statusProto[r.Status],
		CreatedAt: tsProto(r.CreatedAt),
		HandledAt: tsProto(r.HandledAt),
		HandledBy: names[r.HandledBy],
		Note:      r.Note,
	}
	if r.ChatMessageID.Valid {
		out.ChatMessageId = uuid.UUID(r.ChatMessageID.Bytes).String()
	}
	out.ChatBody = r.ChatBody.String
	if r.GameID.Valid {
		out.GameId = uuid.UUID(r.GameID.Bytes).String()
	}
	return out
}
