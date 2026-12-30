import { z } from "zod";

/** An omitted switch inherits the table flow's default, never another switch. */
export const tableFeaturesSchema = z
  .object({
    chat: z.boolean().optional(),
    rulebooks: z.boolean().optional(),
    board: z.boolean().optional(),
    autoCombat: z.boolean().optional(),
    tacticalMap: z.boolean().optional(),
    sceneChat: z.boolean().optional(),
    music: z.boolean().optional(),
  })
  .strict();
export type TableFeatures = z.infer<typeof tableFeaturesSchema>;

export function resolveTableFeatures(tables: { generic?: unknown; features?: TableFeatures }) {
  const { features } = tables;
  const generic = !!tables.generic;
  const chat = features?.chat ?? generic;
  const tacticalMap = features?.tacticalMap ?? false;
  return {
    chat,
    rulebooks: features?.rulebooks ?? generic,
    board: features?.board ?? generic,
    autoCombat: features?.autoCombat ?? false,
    tacticalMap,
    // Channels are scenes of the map. The platform's chat keeps them apart by itself; a module
    // with a chat of its own says that it does (ctx.tactical.scenes).
    sceneChat: tacticalMap && (features?.sceneChat ?? chat),
    music: features?.music ?? false,
  };
}
