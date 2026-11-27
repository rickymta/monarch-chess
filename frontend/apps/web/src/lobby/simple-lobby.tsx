import { GameRoomPanel } from "./panels/game-room-panel";
import { ZONE_PANELS } from "./zone-panels";
import { LOBBY_ZONES } from "./zones";

const FULL_WIDTH = new Set<string>(["ghep-tran", "phong-game"]);

/** The plain lobby: one section per zone. Works without WebGL and with assistive tech. */
export function SimpleLobby() {
  return (
    <div className="space-y-6">
      <nav aria-label="Các khu">
        <ul className="flex flex-wrap gap-2">
          {LOBBY_ZONES.map((z) => (
            <li key={z.id}>
              <a
                href={`#khu-${z.id}`}
                className="inline-block rounded-md border px-3 py-1.5 text-sm hover:border-primary/60"
              >
                {z.title}
              </a>
            </li>
          ))}
        </ul>
      </nav>
      <div className="grid gap-6 md:grid-cols-2">
        {LOBBY_ZONES.map((z) => {
          const Panel = ZONE_PANELS[z.id];
          return (
            <section
              key={z.id}
              id={`khu-${z.id}`}
              role="group"
              aria-labelledby={`khu-${z.id}-title`}
              className={FULL_WIDTH.has(z.id) ? "space-y-2 md:col-span-2" : "space-y-2"}
            >
              <h2 id={`khu-${z.id}-title`} className="font-heading text-lg text-primary">
                {z.title}
              </h2>
              <p className="text-sm text-muted-foreground">{z.summary}</p>
              {z.id === "phong-game" ? <GameRoomPanel wide /> : <Panel />}
            </section>
          );
        })}
      </div>
    </div>
  );
}
