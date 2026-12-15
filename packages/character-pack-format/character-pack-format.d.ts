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
