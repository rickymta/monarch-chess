import { RatingCategory, Role } from "@monarch/api";

const RANK: Record<Role, number> = {
  [Role.UNSPECIFIED]: 0,
  [Role.PLAYER]: 1,
  [Role.MODERATOR]: 2,
  [Role.ADMIN]: 3,
};

/** True when `role` is at least `min` (player < moderator < admin). */
export function hasRole(role: Role, min: Role): boolean {
  return RANK[role] >= RANK[min];
}

export { Role };

export const ROLE_LABEL: Record<number, string> = {
  [Role.PLAYER]: "Người chơi",
  [Role.MODERATOR]: "Kiểm duyệt viên",
  [Role.ADMIN]: "Quản trị viên",
};

export const RATING_CATEGORIES: readonly [RatingCategory, string][] = [
  [RatingCategory.BULLET, "Bullet"],
  [RatingCategory.BLITZ, "Blitz"],
  [RatingCategory.RAPID, "Rapid"],
];
