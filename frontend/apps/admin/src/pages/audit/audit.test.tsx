import { create } from "@bufbuild/protobuf";
import { ValueSchema } from "@bufbuild/protobuf/wkt";
import {
  AdminAuditService,
  AuditEntrySchema,
  Role,
  UserSummarySchema,
  type ListAuditLogRequest,
} from "@monarch/api";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { createTestTransport, renderAdmin } from "@/test/render";

const ACTOR = "77777777-7777-4777-8777-777777777777";

const entry = create(AuditEntrySchema, {
  id: "e1",
  actor: create(UserSummarySchema, { id: ACTOR, displayName: "Quản trị A" }),
  action: "user.ban",
  targetType: "user",
  targetId: "t1",
  before: create(ValueSchema, {
    kind: {
      case: "structValue",
      value: { fields: { banned: { kind: { case: "boolValue", value: false } } } },
    },
  }),
  after: create(ValueSchema, {
    kind: {
      case: "structValue",
      value: { fields: { banned: { kind: { case: "boolValue", value: true } } } },
    },
  }),
  reason: "Gian lận",
});

function setup(onList: (r: ListAuditLogRequest) => void, role = Role.ADMIN) {
  return createTestTransport({
    role,
    routes: ({ service }) => {
      service(AdminAuditService, {
        listAuditLog: (req) => {
          onList(req);
          return { entries: [entry], page: { page: 1, pageSize: 20, total: 1 } };
        },
      });
    },
  });
}

describe("audit log", () => {
  it("sends the action filter", async () => {
    const lists: ListAuditLogRequest[] = [];
    renderAdmin(
      "/admin/audit",
      setup((r) => lists.push(r)),
    );
    await screen.findByText("Quản trị A");
    fireEvent.change(screen.getByLabelText("Lọc action"), { target: { value: "user.ban" } });
    await waitFor(() => expect(lists.at(-1)).toMatchObject({ action: "user.ban" }));
  });

  it("sends actor, target and Vietnam-time date range filters", async () => {
    const lists: ListAuditLogRequest[] = [];
    renderAdmin(
      "/admin/audit",
      setup((r) => lists.push(r)),
    );
    await screen.findByText("Quản trị A");
    fireEvent.change(screen.getByLabelText("Id người làm"), { target: { value: ACTOR } });
    fireEvent.change(screen.getByLabelText("Loại đối tượng"), { target: { value: "user" } });
    fireEvent.change(screen.getByLabelText("Id đối tượng"), { target: { value: "t1" } });
    fireEvent.change(screen.getByLabelText("Từ ngày (giờ Việt Nam)"), {
      target: { value: "2026-11-01" },
    });
    fireEvent.change(screen.getByLabelText("Đến ngày (giờ Việt Nam)"), {
      target: { value: "2026-11-02" },
    });
    await waitFor(() => {
      const last = lists.at(-1);
      expect(last).toMatchObject({ actorId: ACTOR, targetType: "user", targetId: "t1" });
      expect(last?.from && Number(last.from.seconds)).toBe(
        Date.parse("2026-11-01T00:00:00+07:00") / 1000,
      );
      // "to" is inclusive: end of the picked day.
      expect(last?.to && Number(last.to.seconds)).toBe(
        Math.floor(Date.parse("2026-11-02T23:59:59.999+07:00") / 1000),
      );
    });
  });

  it("does not send a malformed actor id and says so", async () => {
    const lists: ListAuditLogRequest[] = [];
    renderAdmin(
      "/admin/audit",
      setup((r) => lists.push(r)),
    );
    await screen.findByText("Quản trị A");
    fireEvent.change(screen.getByLabelText("Id người làm"), { target: { value: "abc" } });
    expect(await screen.findByText("Id người làm phải là UUID")).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 400));
    expect(lists.every((l) => l.actorId === "")).toBe(true);
  });

  it("shows before and after JSON when a row is opened", async () => {
    renderAdmin(
      "/admin/audit",
      setup(() => {}),
    );
    fireEvent.click(await screen.findByText("Gian lận"));
    const scope = await screen.findByRole("dialog", { name: "Chi tiết thay đổi" });
    expect(within(scope).getByText(/"banned": false/)).toBeInTheDocument();
    expect(within(scope).getByText(/"banned": true/)).toBeInTheDocument();
  });

  it("pre-fills the actor filter from the actor search param", async () => {
    const lists: ListAuditLogRequest[] = [];
    renderAdmin(
      `/admin/audit?actor=${ACTOR}`,
      setup((r) => lists.push(r)),
    );
    expect(await screen.findByLabelText("Id người làm")).toHaveValue(ACTOR);
    await waitFor(() => expect(lists.at(-1)).toMatchObject({ actorId: ACTOR }));
  });

  it("filters by actor when the actor cell is clicked", async () => {
    const lists: ListAuditLogRequest[] = [];
    renderAdmin(
      "/admin/audit",
      setup((r) => lists.push(r)),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Quản trị A" }));
    await waitFor(() => expect(lists.at(-1)).toMatchObject({ actorId: ACTOR }));
    expect(screen.getByLabelText("Id người làm")).toHaveValue(ACTOR);
    // The click filters; it must not open the detail dialog.
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("is not reachable by a moderator", async () => {
    renderAdmin(
      "/admin/audit",
      setup(() => {}, Role.MODERATOR),
    );
    expect(await screen.findByText(/không có quyền/i)).toBeInTheDocument();
  });
});
