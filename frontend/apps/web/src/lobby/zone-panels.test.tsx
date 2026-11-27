import { expect, it } from "vitest";
import { ZONE_PANELS } from "./zone-panels";
import { LOBBY_ZONES } from "./zones";

it("has a panel for every zone", () => {
  for (const z of LOBBY_ZONES) expect(ZONE_PANELS[z.id]).toBeTypeOf("function");
});
