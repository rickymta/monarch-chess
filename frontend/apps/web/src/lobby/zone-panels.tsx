import type { ComponentType } from "react";
import { GameRoomPanel } from "./panels/game-room-panel";
import { LeaderboardPanel } from "./panels/leaderboard-panel";
import { LivePanel } from "./panels/live-panel";
import { MatchmakingPanel } from "./panels/matchmaking-panel";
import { ShopPanel } from "./panels/shop-panel";
import { WardrobePanel } from "./panels/wardrobe-panel";
import type { ZoneId } from "./zones";

/** The content of each zone. Adding a zone to `LOBBY_ZONES` fails to typecheck until it is here. */
export const ZONE_PANELS: Record<ZoneId, ComponentType> = {
  "ghep-tran": MatchmakingPanel,
  "phong-game": GameRoomPanel,
  "bang-xep-hang": LeaderboardPanel,
  "khan-dai": LivePanel,
  "cua-hang": ShopPanel,
  "phong-thay-do": WardrobePanel,
};
