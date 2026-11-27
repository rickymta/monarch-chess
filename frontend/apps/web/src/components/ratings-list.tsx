import { RatingCategory, type Rating } from "@monarch/api";

const CATEGORIES = [
  { category: RatingCategory.BULLET, label: "Bullet" },
  { category: RatingCategory.BLITZ, label: "Blitz" },
  { category: RatingCategory.RAPID, label: "Rapid" },
] as const;

export const categoryLabel = (c: RatingCategory) =>
  CATEGORIES.find((x) => x.category === c)?.label ?? "";

/** Elo per time control; "—" while a category has no rating yet. */
export function RatingsList({ ratings }: { ratings: Rating[] }) {
  return (
    <ul className="grid grid-cols-3 gap-2 text-center">
      {CATEGORIES.map(({ category, label }) => {
        const r = ratings.find((x) => x.category === category);
        return (
          <li key={category} className="rounded-md border p-2">
            <span className="block text-xs text-muted-foreground">{label}</span>{" "}
            <strong className="text-lg">{r ? r.rating : "—"}</strong>
          </li>
        );
      })}
    </ul>
  );
}
