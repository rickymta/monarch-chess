import { create } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import {
  AdminProgressionService,
  OutboxFilter,
  OutboxRowSchema,
  Role,
  type ListOutboxRequest,
  type RetryOutboxRequest,
} from "@monarch/api";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { createTestTransport, renderAdmin } from "@/test/render";

const G1 = "88888888-8888-4888-8888-888888888881";
const G2 = "88888888-8888-4888-8888-888888888882";

const rows = [
  create(OutboxRowSchema, { gameId: G1, kind: "finish", attempts: 10, lastError: "boom" }),
  create(OutboxRowSchema, { gameId: G2, kind: "annul", attempts: 2, lastError: "tạm lỗi" }),
];

function setup(opts: {
  role?: Role;
  onList?: (r: ListOutboxRequest) => void;
  onRetry?: (r: RetryOutboxRequest) => void;
  retryError?: boolean;
}) {
  return createTestTransport({
    role: opts.role ?? Role.ADMIN,
    routes: ({ service }) => {
      service(AdminProgressionService, {
        listOutbox: (req) => {
          opts.onList?.(req);
          return { rows, page: { page: 1, pageSize: 20, total: 2 } };
        },
        retryOutbox: (req) => {
          opts.onRetry?.(req);
          if (opts.retryError)
            throw new ConnectError("Dòng đã xử lý xong", Code.FailedPrecondition);
          return { row: rows[0] };
        },
      });
    },
  });
}

describe("progression outbox", () => {
  it("defaults to failed rows and switches filter by tab", async () => {
    const lists: ListOutboxRequest[] = [];
    renderAdmin("/admin/progression", setup({ onList: (r) => lists.push(r) }));
    await screen.findAllByText("finish");
    expect(lists[0]).toMatchObject({ filter: OutboxFilter.FAILED });
    fireEvent.click(screen.getByRole("tab", { name: "Đang chờ" }));
    await waitFor(() => expect(lists.at(-1)).toMatchObject({ filter: OutboxFilter.PENDING }));
    fireEvent.click(screen.getByRole("tab", { name: "Tất cả" }));
    await waitFor(() => expect(lists.at(-1)).toMatchObject({ filter: OutboxFilter.ALL }));
  });

  it("links the game and offers retry only for failed rows", async () => {
    renderAdmin("/admin/progression", setup({}));
    const failed = (await screen.findByText("boom")).closest("tr") as HTMLElement;
    const pending = screen.getByText("tạm lỗi").closest("tr") as HTMLElement;
    expect(within(failed).getByRole("link", { name: G1 })).toHaveAttribute(
      "href",
      `/admin/games/${G1}`,
    );
    expect(within(failed).getByRole("button", { name: "Thử lại" })).toBeInTheDocument();
    expect(within(pending).queryByRole("button", { name: "Thử lại" })).not.toBeInTheDocument();
  });

  it("retries a failed row with an optional reason", async () => {
    const calls: RetryOutboxRequest[] = [];
    renderAdmin("/admin/progression", setup({ onRetry: (r) => calls.push(r) }));
    fireEvent.click(await screen.findByRole("button", { name: "Thử lại" }));
    fireEvent.change(screen.getByLabelText(/Lý do/), { target: { value: "Đã sửa lỗi" } });
    fireEvent.click(screen.getByRole("button", { name: "Xác nhận thử lại" }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toMatchObject({ gameId: G1, kind: "finish", reason: "Đã sửa lỗi" });
  });

  it("shows the backend error when retry fails", async () => {
    renderAdmin("/admin/progression", setup({ retryError: true }));
    fireEvent.click(await screen.findByRole("button", { name: "Thử lại" }));
    fireEvent.click(screen.getByRole("button", { name: "Xác nhận thử lại" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Dòng đã xử lý xong");
  });

  it("is not reachable by a moderator", async () => {
    renderAdmin("/admin/progression", setup({ role: Role.MODERATOR }));
    expect(await screen.findByText(/không có quyền/i)).toBeInTheDocument();
  });
});
