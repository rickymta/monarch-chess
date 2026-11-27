import { RankTier, type SeasonRank } from "@monarch/api";

const TIER_NAMES: Partial<Record<RankTier, string>> = {
  [RankTier.PAWN]: "Tốt",
  [RankTier.KNIGHT]: "Mã",
  [RankTier.BISHOP]: "Tượng",
  [RankTier.ROOK]: "Xe",
  [RankTier.QUEEN]: "Hậu",
  [RankTier.KING]: "Vua",
};
const ROMAN = ["", "I", "II", "III"];

/** e.g. "Mã II · 35 điểm"; the division is omitted when it is 0. */
export function rankText(rank: SeasonRank): string {
  const name = TIER_NAMES[rank.tier] ?? "";
  const division = ROMAN[rank.division] ?? String(rank.division);
  return `${[name, division].filter(Boolean).join(" ")} · ${rank.points} điểm`;
}

export function RankBadge({ rank }: { rank: SeasonRank }) {
  return (
    <span className="inline-flex rounded-full border border-primary px-2 py-0.5 text-xs font-semibold text-primary">
      {rankText(rank)}
    </span>
  );
}
