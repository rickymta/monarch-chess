import { Color, GameResult, RankTier, type Game } from "@monarch/api";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import type { PostGame } from "@/realtime/post-game-store";
import { resultFor, terminationLabel, type GameOutcome } from "./labels";

const HEADLINES: Record<GameOutcome, string> = {
  win: "Bạn thắng",
  loss: "Bạn thua",
  draw: "Hòa",
  aborted: "Ván đã kết thúc",
};

const TIERS: Record<RankTier, string> = {
  [RankTier.UNSPECIFIED]: "",
  [RankTier.PAWN]: "Tốt",
  [RankTier.KNIGHT]: "Mã",
  [RankTier.BISHOP]: "Tượng",
  [RankTier.ROOK]: "Xe",
  [RankTier.QUEEN]: "Hậu",
  [RankTier.KING]: "Vua",
};

export function resultHeadline(game: Game, myColor: Color): string {
  const r = resultFor(game, myColor);
  if (r) return HEADLINES[r];
  return game.result === GameResult.WHITE_WINS ? "Trắng thắng" : "Đen thắng";
}

export function signed(n: number) {
  return n > 0 ? `+${n}` : String(n);
}

export interface ResultFigures {
  ratingDelta?: number;
  points?: number;
  xp?: number;
  rank?: { delta: number; tier: RankTier; division: number; points: number };
  levelUp?: number;
  items: string[];
}

/**
 * What a finished game changed for the player. The stored `game.outcome` wins; XP and season
 * rank fall back to the live event store until the server has processed progression. Level-ups
 * and granted items are not stored, so they only ever come from the event store.
 */
export function resultFigures(
  game: Game,
  myColor: Color,
  post: PostGame | undefined,
): ResultFigures {
  const o = game.outcome;
  const mine = (w?: number, b?: number) => (myColor === Color.WHITE ? w : b);
  const figures: ResultFigures = { items: post?.grantedItemIds ?? [] };
  if (game.rated) {
    figures.ratingDelta = o
      ? mine(o.whiteRatingDelta, o.blackRatingDelta)
      : mine(post?.whiteRatingDelta, post?.blackRatingDelta);
  }
  // Only the winner is awarded points.
  const points = o ? Number(o.pointsAwarded) : Number(post?.pointsAwarded ?? 0);
  if (points > 0 && resultFor(game, myColor) === "win") figures.points = points;
  const stored = !!o?.progressionReady;
  const xp = stored ? Number(o.xpGained) : Number(post?.xpGained ?? 0);
  if (xp > 0) figures.xp = xp;
  const rankDelta = stored ? o.rankDelta : (post?.rankDelta ?? 0);
  if (rankDelta) {
    figures.rank = stored
      ? { delta: rankDelta, tier: o.tier, division: o.division, points: o.rankPoints }
      : {
          delta: rankDelta,
          tier: post?.tier ?? RankTier.UNSPECIFIED,
          division: post?.division ?? 0,
          points: 0,
        };
  }
  if (post?.levelUp) figures.levelUp = post.level ?? 0;
  return figures;
}

interface Props {
  game: Game;
  myColor: Color;
  post?: PostGame;
  onReplay(): void;
  onLobby(): void;
}

export function ResultDialog({ game, myColor, post, onReplay, onLobby }: Props) {
  const f = resultFigures(game, myColor, post);
  const lines: string[] = [];
  if (f.ratingDelta !== undefined) lines.push(`Elo: ${signed(f.ratingDelta)}`);
  if (f.points) lines.push(`Điểm: +${f.points}`);
  if (f.xp) lines.push(`Kinh nghiệm: +${f.xp}`);
  if (f.levelUp !== undefined) lines.push(`Lên cấp ${f.levelUp || ""}`.trim());
  if (f.rank) {
    const tier = TIERS[f.rank.tier];
    lines.push(`Hạng mùa: ${signed(f.rank.delta)}${tier ? ` (${tier})` : ""}`);
  }
  if (f.items.length) lines.push(`Vật phẩm mới: ${f.items.length}`);
  return (
    <Dialog open title={resultHeadline(game, myColor)} onClose={onReplay}>
      <p className="text-sm text-muted-foreground">Lý do: {terminationLabel(game.termination)}</p>
      {lines.length > 0 ? (
        <ul className="mt-3 space-y-1 text-sm">
          {lines.map((l) => (
            <li key={l}>{l}</li>
          ))}
        </ul>
      ) : null}
      <div className="mt-5 flex gap-2">
        <Button className="flex-1" onClick={onLobby}>
          Về sảnh
        </Button>
        <Button variant="outline" className="flex-1" onClick={onReplay}>
          Xem lại
        </Button>
      </div>
    </Dialog>
  );
}
