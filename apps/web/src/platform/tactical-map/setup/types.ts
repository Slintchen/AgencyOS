import type { Definition, Variable } from "../events/types";
import type { Pawn, Point, Scene } from "../model";

// A slot is not a pawn with the player flag set. No identity, sheet, ownership,
// coordinates from a rehearsal or other table state belongs in this template.
export type Slot = Point & { id: string; name: string; scene: string };
type Decoration = Pick<Pawn, "id" | "name" | "x" | "y" | "portrait" | "hidden" | "sprite" | "down">;
export type SetupScene = Pick<
  Scene,
  | "name"
  | "width"
  | "height"
  | "ground"
  | "rugs"
  | "objects"
  | "props"
  | "blocked"
  | "opaque"
  | "secrets"
  | "underlay"
  | "pictures"
  | "lights"
  | "spawns"
  | "portals"
  | "weather"
  | "effect"
> & { id: string; pawns?: Decoration[] };

export type TacticalSetup = {
  scenes: SetupScene[];
  slots: Slot[];
  events: Definition[];
  variables: Variable[];
  utcOffsetMinutes: number;
};
