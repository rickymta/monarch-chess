import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import {
  AdminReportService,
  AdminUserService,
  ReportReason,
  ReportSchema,
  ReportStatus,
  Role,
  UserSummarySchema,
  type BanUserRequest,
  type DismissReportRequest,
  type ListReportsRequest,
  type ResolveReportRequest,
} from "@monarch/api";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { createTestTransport, renderAdmin } from "@/test/render";

const REPORT_ID = "44444444-4444-4444-8444-444444444444";
const TARGET_ID = "55555555-5555-4555-8555-555555555555";
const GAME_ID = "66666666-6666-4666-8666-666666666666";

const mkReport = (extra: MessageInitShape<typeof ReportSchema> = {}) =>
  create(ReportSchema, {
    id: REPORT_ID,
    reporter: create(UserSummarySchema, { id: "r1", displayName: "Alice" }),
    target: create(UserSummarySchema, { id: TARGET_ID, displayName: "Bob", role: Role.PLAYER }),
    gameId: GAME_ID,
    reason: ReportReason.CHEATING,
    details: "Dùng engine",
    status: ReportStatus.OPEN,
    ...extra,
  });
const report = mkReport();

function setup(opts: {
  onList?: (r: ListReportsRequest) => void;
  onResolve?: (r: ResolveReportRequest) => void;
  onDismiss?: (r: DismissReportRequest) => void;
  onBan?: (r: BanUserRequest) => void;
  resolveError?: boolean;
  role?: Role;
  reports?: (req: ListReportsRequest) => { reports: (typeof report)[]; total: number };
}) {
  return createTestTransport({
    role: opts.role ?? Role.MODERATOR,
    routes: ({ service }) => {
      service(AdminReportService, {
        listReports: (req) => {
          opts.onList?.(req);
          if (opts.reports) {
            const r = opts.reports(req);
            return {
              reports: r.reports,
              page: { page: req.page?.page ?? 1, pageSize: 20, total: r.total },
            };
          }
          return { reports: [report], page: { page: 1, pageSize: 20, total: 1 } };
        },
        resolveReport: (req) => {
          opts.onResolve?.(req);
          if (opts.resolveError)
            throw new ConnectError("Báo cáo đã được xử lý", Code.FailedPrecondition);
          return { report };
        },
        dismissReport: (req) => {
          opts.onDismiss?.(req);
          return { report };
        },
      });
      service(AdminUserService, {
        banUser: (req) => {
          opts.onBan?.(req);
          return {};
        },
      });
    },
  });
}

describe("reports queue", () => {
  it("lists open reports with target profile link and game link", async () => {
    const lists: ListReportsRequest[] = [];
    renderAdmin("/admin/reports", setup({ onList: (r) => lists.push(r) }));
    const row = (await screen.findByText("Dùng engine")).closest("tr") as HTMLElement;
    expect(lists[0]).toMatchObject({ status: ReportStatus.OPEN });
    expect(within(row).getByRole("link", { name: "Bob" })).toHaveAttribute(
      "href",
      `/admin/users/${TARGET_ID}`,
    );
    expect(within(row).getByRole("link", { name: "Xem ván" })).toHaveAttribute(
      "href",
      `/admin/games/${GAME_ID}`,
    );
    expect(within(row).getByText("Alice")).toBeInTheDocument();
  });

  it("switches tab to filter by status and hides actions for handled reports", async () => {
    const lists: ListReportsRequest[] = [];
    renderAdmin("/admin/reports", setup({ onList: (r) => lists.push(r) }));
    await screen.findByText("Dùng engine");
    fireEvent.click(screen.getByRole("tab", { name: "Đã xử lý" }));
    await waitFor(() => expect(lists.at(-1)).toMatchObject({ status: ReportStatus.RESOLVED }));
    expect(screen.queryByRole("button", { name: "Bỏ qua" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: "Đã bỏ qua" }));
    await waitFor(() => expect(lists.at(-1)).toMatchObject({ status: ReportStatus.DISMISSED }));
  });

  it("resolves with the typed note", async () => {
    const calls: ResolveReportRequest[] = [];
    renderAdmin("/admin/reports", setup({ onResolve: (r) => calls.push(r) }));
    fireEvent.click(await screen.findByRole("button", { name: "Đã xử lý" }));
    fireEvent.change(screen.getByLabelText("Ghi chú (không bắt buộc)"), {
      target: { value: "Đã cảnh cáo" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Xác nhận đã xử lý" }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toMatchObject({ reportId: REPORT_ID, note: "Đã cảnh cáo" });
  });

  it("dismisses with an empty note", async () => {
    const calls: DismissReportRequest[] = [];
    renderAdmin("/admin/reports", setup({ onDismiss: (r) => calls.push(r) }));
    fireEvent.click(await screen.findByRole("button", { name: "Bỏ qua" }));
    fireEvent.click(screen.getByRole("button", { name: "Xác nhận bỏ qua" }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toMatchObject({ reportId: REPORT_ID, note: "" });
  });

  it("shows the backend error when the report was already handled", async () => {
    renderAdmin("/admin/reports", setup({ resolveError: true }));
    fireEvent.click(await screen.findByRole("button", { name: "Đã xử lý" }));
    fireEvent.click(screen.getByRole("button", { name: "Xác nhận đã xử lý" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Báo cáo đã được xử lý");
  });

  it("opens the ban dialog for the reported user", async () => {
    const calls: BanUserRequest[] = [];
    renderAdmin("/admin/reports", setup({ onBan: (r) => calls.push(r) }));
    fireEvent.click(await screen.findByRole("button", { name: "Khoá người này" }));
    fireEvent.change(screen.getByLabelText(/Lý do/), { target: { value: "Gian lận" } });
    fireEvent.click(screen.getByRole("button", { name: "Khoá người dùng" }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toMatchObject({ userId: TARGET_ID, reason: "Gian lận" });
  });

  it("accepts and sends a note longer than 500 characters", async () => {
    const calls: ResolveReportRequest[] = [];
    renderAdmin("/admin/reports", setup({ onResolve: (r) => calls.push(r) }));
    fireEvent.click(await screen.findByRole("button", { name: "Đã xử lý" }));
    const note = "a".repeat(900);
    const textarea = screen.getByLabelText("Ghi chú (không bắt buộc)");
    expect(textarea).toHaveAttribute("maxlength", "1000");
    fireEvent.change(textarea, { target: { value: note } });
    fireEvent.click(screen.getByRole("button", { name: "Xác nhận đã xử lý" }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]?.note).toBe(note);
  });

  it("hides the ban button when the staff cannot act on the target", async () => {
    const peer = mkReport({
      target: create(UserSummarySchema, {
        id: TARGET_ID,
        displayName: "Bob",
        role: Role.MODERATOR,
      }),
    });
    renderAdmin("/admin/reports", setup({ reports: () => ({ reports: [peer], total: 1 }) }));
    await screen.findByText("Dùng engine");
    expect(screen.getByRole("button", { name: "Bỏ qua" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Khoá người này" })).not.toBeInTheDocument();
  });

  it("shows note and handler columns on handled tabs", async () => {
    const handled = mkReport({
      status: ReportStatus.RESOLVED,
      note: "Đã cảnh cáo",
      handledBy: create(UserSummarySchema, { id: "m1", displayName: "Mod Minh" }),
    });
    renderAdmin("/admin/reports", setup({ reports: () => ({ reports: [handled], total: 1 }) }));
    fireEvent.click(await screen.findByRole("tab", { name: "Đã xử lý" }));
    expect(await screen.findByRole("columnheader", { name: "Ghi chú" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Xử lý bởi" })).toBeInTheDocument();
    expect(screen.getByText("Đã cảnh cáo")).toBeInTheDocument();
    expect(screen.getByText("Mod Minh")).toBeInTheDocument();
  });

  it("steps back to the last valid page when a mutation empties the current one", async () => {
    let handled = false;
    const lists: ListReportsRequest[] = [];
    renderAdmin(
      "/admin/reports",
      setup({
        onList: (r) => lists.push(r),
        reports: (req) => {
          const p = req.page?.page ?? 1;
          if (handled)
            return p === 1 ? { reports: [report], total: 20 } : { reports: [], total: 20 };
          return p === 1
            ? { reports: [report], total: 21 }
            : { reports: [mkReport({ details: "Trang hai" })], total: 21 };
        },
        onResolve: () => {
          handled = true;
        },
      }),
    );
    await screen.findByText("Dùng engine");
    fireEvent.click(screen.getByRole("button", { name: "Trang sau" }));
    fireEvent.click(await screen.findByRole("button", { name: "Đã xử lý" }));
    fireEvent.click(screen.getByRole("button", { name: "Xác nhận đã xử lý" }));
    expect(await screen.findByText("Dùng engine")).toBeInTheDocument();
    expect(screen.getByText("Trang 1 / 1")).toBeInTheDocument();
  });
});

describe("reports with chat message", () => {
  it("shows the reported chat body as plain text", async () => {
    renderAdmin(
      "/admin/reports",
      setup({
        reports: () => ({
          reports: [mkReport({ chatMessageId: "m1", chatBody: "<b>xấu</b> quá" })],
          total: 1,
        }),
      }),
    );
    const quote = await screen.findByText(/Tin nhắn bị báo cáo/);
    expect(quote).toHaveTextContent("<b>xấu</b> quá");
    expect(quote.querySelector("b")).toBeNull();
  });
});
