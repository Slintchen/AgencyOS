import { z } from "zod";

/** An omitted switch inherits the table flow's default, never another switch. */
export const tableFeaturesSchema = z
  .object({
    chat: z.boolean().optional(),
    rulebooks: z.boolean().optional(),
    board: z.boolean().optional(),
    autoCombat: z.boolean().optional(),
    // Reserved names, not services. In particular, CoC7's private music is not platform music.
    tacticalMap: z.literal(false).optional(),
    music: z.literal(false).optional(),
  })
  .strict();
export type TableFeatures = z.infer<typeof tableFeaturesSchema>;

export function resolveTableFeatures(tables: { generic?: unknown; features?: TableFeatures }) {
  const { features } = tables;
  const generic = !!tables.generic;
  return {
    chat: features?.chat ?? generic,
    rulebooks: features?.rulebooks ?? generic,
    board: features?.board ?? generic,
    autoCombat: features?.autoCombat ?? false,
    tacticalMap: false,
    music: false,
  };
}
