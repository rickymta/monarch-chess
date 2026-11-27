import { create, type MessageInitShape } from "@bufbuild/protobuf";
import {
  Color,
  GameSchema,
  GameStatus,
  MoveSchema,
  UserSummarySchema,
  type Game,
} from "@monarch/api";
import { canAbort, canOfferDraw, canRespondDraw, canResign, myColorIn } from "./permissions";

function moves(n: number) {
  return Array.from({ length: n }, (_, i) => create(MoveSchema, { ply: i + 1 }));
}

function makeGame(over: MessageInitShape<typeof GameSchema> = {}): Game {
  return create(GameSchema, {
    status: GameStatus.ACTIVE,
    white: create(UserSummarySchema, { id: "w" }),
    black: create(UserSummarySchema, { id: "b" }),
    moves: moves(4),
    ...over,
  });
}

describe("myColorIn", () => {
  it("finds my seat or UNSPECIFIED for spectators", () => {
    const g = makeGame();
    expect(myColorIn(g, "w")).toBe(Color.WHITE);
    expect(myColorIn(g, "b")).toBe(Color.BLACK);
    expect(myColorIn(g, "x")).toBe(Color.UNSPECIFIED);
    expect(myColorIn(makeGame({ black: undefined }), "")).toBe(Color.UNSPECIFIED);
  });
});

describe("canAbort", () => {
  it("lets black abort after white's first move only while black has not moved", () => {
    expect(canAbort(makeGame({ moves: moves(1) }), Color.BLACK)).toBe(true);
    expect(canAbort(makeGame({ moves: moves(2) }), Color.BLACK)).toBe(false);
  });
  it("lets white abort only before any move", () => {
    expect(canAbort(makeGame({ moves: moves(0) }), Color.WHITE)).toBe(true);
    expect(canAbort(makeGame({ moves: moves(1) }), Color.WHITE)).toBe(false);
  });
  it("lets the seated creator abort a waiting game", () => {
    const waiting = makeGame({ status: GameStatus.WAITING, moves: [], black: undefined });
    expect(canAbort(waiting, Color.WHITE)).toBe(true);
    expect(canAbort(waiting, Color.UNSPECIFIED)).toBe(false);
  });
  it("is false for spectators and finished games", () => {
    expect(canAbort(makeGame({ moves: moves(0) }), Color.UNSPECIFIED)).toBe(false);
    expect(canAbort(makeGame({ status: GameStatus.FINISHED, moves: [] }), Color.WHITE)).toBe(false);
  });
});

describe("canResign", () => {
  it("needs an active game with at least two plies and a seat", () => {
    expect(canResign(makeGame({ moves: moves(1) }), Color.WHITE)).toBe(false);
    expect(canResign(makeGame({ moves: moves(2) }), Color.WHITE)).toBe(true);
    expect(canResign(makeGame({ moves: moves(2) }), Color.UNSPECIFIED)).toBe(false);
    expect(canResign(makeGame({ status: GameStatus.FINISHED }), Color.WHITE)).toBe(false);
  });
});

describe("draw offers", () => {
  it("blocks offering while my own offer is pending", () => {
    expect(canOfferDraw(makeGame({ drawOffer: Color.WHITE }), Color.WHITE)).toBe(false);
    expect(canOfferDraw(makeGame({ drawOffer: Color.UNSPECIFIED }), Color.WHITE)).toBe(true);
  });
  it("stays allowed when the opponent has offered", () => {
    expect(canOfferDraw(makeGame({ drawOffer: Color.BLACK }), Color.WHITE)).toBe(true);
  });
  it("needs two plies and an active game", () => {
    expect(canOfferDraw(makeGame({ moves: moves(1) }), Color.WHITE)).toBe(false);
    expect(canOfferDraw(makeGame({ status: GameStatus.FINISHED }), Color.WHITE)).toBe(false);
    expect(canOfferDraw(makeGame(), Color.UNSPECIFIED)).toBe(false);
  });
  it("lets me respond only to the opponent's pending offer", () => {
    expect(canRespondDraw(makeGame({ drawOffer: Color.BLACK }), Color.WHITE)).toBe(true);
    expect(canRespondDraw(makeGame({ drawOffer: Color.WHITE }), Color.WHITE)).toBe(false);
    expect(canRespondDraw(makeGame({ drawOffer: Color.UNSPECIFIED }), Color.WHITE)).toBe(false);
    expect(canRespondDraw(makeGame({ drawOffer: Color.BLACK }), Color.UNSPECIFIED)).toBe(false);
  });
});
