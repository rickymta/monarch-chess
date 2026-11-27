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

function signed(n: number) {
  return n > 0 ? `+${n}` : String(n);
}

interface Props {
  game: Game;
  myColor: Color;
  post?: PostGame;
  onReplay(): void;
  onLobby(): void;
}

export function ResultDialog({ game, myColor, post, onReplay, onLobby }: Props) {
  const delta = myColor === Color.WHITE ? post?.whiteRatingDelta : post?.blackRatingDelta;
  const lines: string[] = [];
  if (game.rated && delta !== undefined) lines.push(`Elo: ${signed(delta)}`);
  // GameEnded carries the winner's award only.
  if (post?.pointsAwarded && resultFor(game, myColor) === "win")
    lines.push(`Điểm: +${post.pointsAwarded}`);
  if (post?.xpGained) lines.push(`Kinh nghiệm: +${post.xpGained}`);
  if (post?.levelUp) lines.push(`Lên cấp ${post.level ?? ""}`.trim());
  if (post?.rankDelta) {
    const tier = post.tier ? TIERS[post.tier] : "";
    lines.push(`Hạng mùa: ${signed(post.rankDelta)}${tier ? ` (${tier})` : ""}`);
  }
  if (post?.grantedItemIds?.length) lines.push(`Vật phẩm mới: ${post.grantedItemIds.length}`);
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
