import { cn } from "@/lib/utils";
import { CreateRoomCard, JoinCard } from "./room-cards";

/** Create a private room or join one by code. `wide` lays the two cards side by side. */
export function GameRoomPanel({ wide = false }: { wide?: boolean }) {
  return (
    <div className={cn("grid gap-4", wide && "md:grid-cols-2")}>
      <CreateRoomCard />
      <JoinCard />
    </div>
  );
}
