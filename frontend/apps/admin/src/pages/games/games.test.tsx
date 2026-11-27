import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import {
  AdminGameService,
  GameResult,
  GameStatus,
  GameSchema,
  MoveSchema,
  Role,
  Termination,
  UserSummarySchema,
  type AnnulGameRequest,
  type ListGamesRequest,
} from "@monarch/api";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createTestTransport, renderAdmin } from "@/test/render";
import { ReplayBoard } from "./replay-board";

const GAME_ID = "33333333-3333-4333-8333-333333333333";

const game = (status: GameStatus, extra: MessageInitShape<typeof GameSchema> = {}) =>
  create(GameSchema, {
    id: GAME_ID,
    code: "ABC123",
    white: create(UserSummarySchema, { id: "w", displayName: "Alice" }),
    black: create(UserSummarySchema, { id: "b", displayName: "Bob" }),
    status,
    rated: true,
    moves: ["e4", "e5", "Nf3"].map((san, i) => create(MoveSchema, { ply: i + 1, san })),
    ...extra,
  });

describe("ReplayBoard", () => {
  it("rebuilds positions from SAN and steps with buttons and arrow keys", () => {
    render(<ReplayBoard moves={["e4", "e5", "Nf3"]} />);
    // Start position: no piece on f3, white pawn on e2.
    expect(screen.getByLabelText("f3: ô trống")).toBeInTheDocument();
    expect(screen.getByLabelText("e2: tốt trắng")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Đến cuối" }));
    expect(screen.getByLabelText("f3: mã trắng")).toBeInTheDocument();
    expect(screen.getByLabelText("e4: tốt trắng")).toBeInTheDocument();

    fireEvent.keyDown(screen.getByRole("group", { name: "Bàn cờ xem lại" }), { key: "ArrowLeft" });
    expect(screen.getByLabelText("f3: ô trống")).toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole("group", { name: "Bàn cờ xem lại" }), { key: "ArrowRight" });
    expect(screen.getByLabelText("f3: mã trắng")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Về đầu" }));
    expect(screen.getByLabelText("e2: tốt trắng")).toBeInTheDocument();
  });

  it("jumps to a move picked from the list", () => {
    render(<ReplayBoard moves={["e4", "e5", "Nf3"]} />);
    fireEvent.click(screen.getByRole("button", { name: /^2\. e5/ }));
    expect(screen.getByLabelText("e5: tốt đen")).toBeInTheDocument();
    expect(screen.getByLabelText("f3: ô trống")).toBeInTheDocument();
  });

  it("reports a move that cannot be replayed", () => {
    render(<ReplayBoard moves={["e4", "Qh9"]} />);
    expect(screen.getByRole("alert")).toHaveTextContent("Không dựng lại được nước đi 2");
  });
});

function setup(opts: {
  game: ReturnType<typeof game>;
  role?: Role;
  onAnnul?: (r: AnnulGameRequest) => void;
  onList?: (r: ListGamesRequest) => void;
  annulError?: boolean;
}) {
  return createTestTransport({
    role: opts.role ?? Role.MODERATOR,
    routes: ({ service }) => {
      service(AdminGameService, {
        listGames: (req) => {
          opts.onList?.(req);
          return { games: [opts.game], page: { page: 1, pageSize: 20, total: 1 } };
        },
        getGame: () => ({ game: opts.game }),
        annulGame: (req) => {
          opts.onAnnul?.(req);
          if (opts.annulError) throw new ConnectError("Ván đã bị annul", Code.FailedPrecondition);
          return { game: opts.game };
        },
        abortGame: () => ({ game: opts.game }),
        exportPgn: () => ({ pgn: "1. e4 e5 *" }),
      });
    },
  });
}

describe("game detail", () => {
  it("annuls a finished game with the typed reason", async () => {
    const calls: AnnulGameRequest[] = [];
    renderAdmin(
      `/admin/games/${GAME_ID}`,
      setup({
        game: game(GameStatus.FINISHED, { result: GameResult.WHITE_WINS, termination: Termination.CHECKMATE }),
        onAnnul: (r) => calls.push(r),
      }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Annul" }));
    fireEvent.change(screen.getByLabelText(/Lý do/), { target: { value: "Gian lận" } });
    fireEvent.click(screen.getByRole("button", { name: "Annul ván" }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toMatchObject({ gameId: GAME_ID, reason: "Gian lận" });
  });

  it("shows the backend error when annul fails", async () => {
    renderAdmin(
      `/admin/games/${GAME_ID}`,
      setup({ game: game(GameStatus.FINISHED), annulError: true }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Annul" }));
    fireEvent.change(screen.getByLabelText(/Lý do/), { target: { value: "x" } });
    fireEvent.click(screen.getByRole("button", { name: "Annul ván" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Ván đã bị annul");
  });

  it("offers abort but not annul for an active game", async () => {
    renderAdmin(`/admin/games/${GAME_ID}`, setup({ game: game(GameStatus.ACTIVE) }));
    expect(await screen.findByRole("button", { name: "Huỷ ván" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Annul" })).not.toBeInTheDocument();
  });

  it("does not offer annul for a game that was already annulled", async () => {
    renderAdmin(
      `/admin/games/${GAME_ID}`,
      setup({ game: game(GameStatus.FINISHED, { termination: Termination.ANNULLED }) }),
    );
    expect(await screen.findByRole("button", { name: "Tải PGN" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Annul" })).not.toBeInTheDocument();
  });
});

describe("games list", () => {
  it("sends the filters and links rows to the detail page", async () => {
    const reqs: ListGamesRequest[] = [];
    const { router } = renderAdmin(
      "/admin/games",
      setup({ game: game(GameStatus.FINISHED), onList: (r) => reqs.push(r) }),
    );
    fireEvent.change(await screen.findByLabelText("Lọc trạng thái"), {
      target: { value: String(GameStatus.ACTIVE) },
    });
    fireEvent.click(screen.getByLabelText("Chỉ ván rated"));
    fireEvent.change(screen.getByLabelText("Lọc kiểu kết thúc"), {
      target: { value: String(Termination.RESIGN) },
    });
    fireEvent.change(screen.getByLabelText("Tìm ván"), { target: { value: "ABC123" } });
    await waitFor(() =>
      expect(reqs.at(-1)).toMatchObject({
        status: GameStatus.ACTIVE,
        ratedOnly: true,
        termination: Termination.RESIGN,
        query: "ABC123",
      }),
    );
    fireEvent.click(await screen.findByText("Alice"));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/games/${GAME_ID}`));
  });
});
