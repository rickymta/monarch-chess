package system_test

import (
	"context"
	"testing"

	"connectrpc.com/connect"
	"github.com/google/uuid"

	monarchv1 "monarch/backend/gen/monarch/v1"
	"monarch/backend/internal/testenv"
)

func TestSetMaintenancePublishesAnnouncement(t *testing.T) {
	if testing.Short() {
		t.Skip("needs Docker")
	}
	api := testenv.StartAPI(t, testenv.New(t))
	ctx := context.Background()
	p := api.NewPlayer(t, "Alice")
	ws := p.Dial(t)

	if err := api.App.System.SetMaintenance(ctx, true, "Bảo trì 10 phút", uuid.Nil); err != nil {
		t.Fatal(err)
	}
	ev := ws.WaitFor(t, func(e *monarchv1.ServerEvent) bool { return e.GetAnnouncement() != nil })
	a := ev.GetAnnouncement()
	if ev.Topic != "system" || !a.Maintenance || a.Message != "Bảo trì 10 phút" {
		t.Fatalf("announcement: topic=%s %+v", ev.Topic, a)
	}

	res, err := api.Guest().System.GetSystemStatus(ctx, connect.NewRequest(&monarchv1.GetSystemStatusRequest{}))
	if err != nil {
		t.Fatal(err)
	}
	if !res.Msg.Maintenance || res.Msg.MaintenanceMessage != "Bảo trì 10 phút" || res.Msg.Banner != "" {
		t.Fatalf("status: %+v", res.Msg)
	}

	if err := api.App.System.SetBanner(ctx, "Giải đấu cuối tuần", uuid.Nil); err != nil {
		t.Fatal(err)
	}
	ev = ws.WaitFor(t, func(e *monarchv1.ServerEvent) bool { return e.GetAnnouncement().GetBanner() != "" })
	a = ev.GetAnnouncement()
	if a.Banner != "Giải đấu cuối tuần" || !a.Maintenance || a.Message != "Bảo trì 10 phút" {
		t.Fatalf("banner announcement: %+v", a)
	}

	if err := api.App.System.SetMaintenance(ctx, false, "", uuid.Nil); err != nil {
		t.Fatal(err)
	}
	res, err = api.Guest().System.GetSystemStatus(ctx, connect.NewRequest(&monarchv1.GetSystemStatusRequest{}))
	if err != nil || res.Msg.Maintenance || res.Msg.Banner != "Giải đấu cuối tuần" {
		t.Fatalf("after off: %+v %v", res.Msg, err)
	}
}

func TestSetBannerRejectsTooLong(t *testing.T) {
	if testing.Short() {
		t.Skip("needs Docker")
	}
	api := testenv.StartAPI(t, testenv.New(t))
	long := make([]rune, 501)
	for i := range long {
		long[i] = 'x'
	}
	if err := api.App.System.SetBanner(context.Background(), string(long), uuid.Nil); err == nil {
		t.Fatal("501-char banner accepted")
	}
	if err := api.App.System.SetMaintenance(context.Background(), true, string(long), uuid.Nil); err == nil {
		t.Fatal("501-char message accepted")
	}
}
