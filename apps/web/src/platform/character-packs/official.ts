import type { PackLook } from "../../../../../packages/character-pack-format/character-pack-format.js";
import { requestTimeout } from "../requestTimeout";
import { openPack, type Pack } from "./archive";
import { drawSheet, packLibrary, wornLayers } from "./sheet";

// AgencyOS-64px for the pawns of a map. The web client brings its own copy (officialPack in
// vite.config.ts): the server's catalog is for signed-in users, and a map is also drawn without an
// account, as in the editor at /tactical-map.html. Loaded only once a map or the editor needs it.

let loading: Promise<Pack> | undefined;
export function officialPack() {
  loading ??= load().catch((error) => {
    // Whoever needs it next tries again.
    loading = undefined;
    throw error;
  });
  return loading;
}
async function load() {
  const timeout = requestTimeout(30_000);
  try {
    // The address stays the same from release to release, so ask whether the file did.
    const response = await fetch("/character-packs/agencyos-64px.zip", {
      cache: "no-cache",
      signal: timeout.signal,
    });
    if (!response.ok) throw Error(`HTTP ${response.status}`);
    return await openPack(new Uint8Array(await response.arrayBuffer()));
  } catch (cause) {
    throw Error("AgencyOS-64px 素材没有加载出来，请检查网络。", { cause });
  } finally {
    timeout.dispose?.();
  }
}

/** A pawn's sheet, drawn as its recipe says. */
export async function pawnSheet(look: PackLook) {
  const files = packLibrary(await officialPack()).get(look.group);
  const worn = files ? wornLayers(files, look.parts) : [];
  if (!files || !worn.some((layer) => layer.type === "Body"))
    throw Error("AgencyOS-64px 里没有这个造型的素体。");
  return (await drawSheet(files, worn, look.colors, true))!;
}
