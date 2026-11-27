import { DoorOpen, Eye, Shirt, Store, Swords, Trophy, type LucideIcon } from "lucide-react";
import type { ZoneIcon } from "./zones";

/** Component for each `ZoneIcon` name used by `LOBBY_ZONES`. */
export const ZONE_ICONS: Record<ZoneIcon, LucideIcon> = {
  swords: Swords,
  door: DoorOpen,
  trophy: Trophy,
  eye: Eye,
  store: Store,
  shirt: Shirt,
};
