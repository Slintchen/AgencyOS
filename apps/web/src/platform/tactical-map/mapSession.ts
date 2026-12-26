import { createContext } from "react";
import { decodeImage } from "./background";
import type { parseMap } from "./projectFile";

type Images = Awaited<ReturnType<typeof parseMap>>["images"];

/** Each mounted Studio editor owns one pool. Never fall back to another project's bytes. */
export function memoryBackgrounds(initial: Images) {
  const blobs = new Map<string, Blob>();
  let imported = false;
  function load(images: Images) {
    blobs.clear();
    for (const { id, blob } of images.values()) blobs.set(id, blob);
  }
  load(initial);
  async function readBlob(id: string) {
    const blob = blobs.get(id);
    if (!blob) throw Error("当前地图工程缺少底图");
    return blob;
  }
  return {
    // Only a whole-project import replaces the pool, even if both maps have no images.
    replace(images: Images) {
      load(images);
      imported = true;
    },
    get imported() {
      return imported;
    },
    readBlob,
    readBackground: async (id: string) => decodeImage(await readBlob(id)),
    storeBackground: async (id: string, file: File) => {
      // Copy now: the selected file can be moved or changed before Save and Return.
      blobs.set(id, new Blob([await file.arrayBuffer()], { type: file.type }));
    },
    removeBackground: async (id: string) => {
      blobs.delete(id);
    },
  };
}

export const MapSession = createContext<ReturnType<typeof memoryBackgrounds> | null>(null);
