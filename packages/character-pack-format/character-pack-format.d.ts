export declare const packLimit: number;
export declare const expandedLimit: number;
export declare const officialId = "agencyos-64px";
export type Manifest = {
  format: "AgencyOS" | "RPG Maker";
  id: string;
  name: string;
  author: string;
  license: string;
  redistributable: boolean;
  art: "pixel" | "painted";
};
export type PackInfo = Manifest & {
  size: number;
  sha256: string;
};
export type Catalog = {
  sharing: boolean;
  items: PackInfo[];
};
export declare const validId: RegExp;
export declare function readManifest(raw?: Uint8Array): Manifest;
export declare const nativeSlots: Record<string, string>;
export declare function readLayers(
  manifest: Manifest,
  paths: string[],
): {
  path: string;
  group: string;
  type: string;
  file: string;
  mask: boolean;
  hat: boolean;
}[];
export declare function sheetSize(m: Manifest): readonly [192, 320] | readonly [144, 192];
export declare function checkPng(data: Uint8Array, w: number, h: number): void;
export declare function checkEntry(name: string, size: number): void;
/** What a character wears from a pack of the AgencyOS format. */
export type PackLook = {
  pack: string;
  group: string;
  /** Part numbers by slot (`body`, `hair`, …). A slot that is left out stays empty. */
  parts: Record<string, number>;
  /** Skin, hair, clothes, trim, cloak and accessory as `#rrggbb`; undefined is the artist's own. */
  colors: (string | undefined)[];
};
/** Starts the text form of a look: `pack1:<pack id>:<group>:<parts>[:<colours>]`. */
export declare const recipePrefix = "pack1:";
export declare const recipeLimit = 160;
export declare function readRecipe(value: unknown): PackLook | undefined;
/** The look as text, or undefined if it does not fit into a recipe. */
export declare function writeRecipe(look: PackLook): string | undefined;
/** The look of a recipe a map pawn may have: one that wears the built-in pack. */
export declare function pawnLook(value: unknown): PackLook | undefined;
