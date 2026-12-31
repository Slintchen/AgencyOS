// The module registry: the rules modules this server runs, in this order. A new module is a
// folder with its manifest and one line here. This is the one platform file that names modules.
import { coc7Module } from "./coc7/module.js";
import type { AnyModule } from "./sdk/index.js";
import { triangleModule, type Triangle } from "./ta/module.js";

// Only the bundled TA instance owns the company directory, even on a server with a replacement module.
export function companyDirectory(
  registry: { get(id: string): AnyModule | undefined },
  started: { require(m: AnyModule): unknown },
) {
  if (registry.get("ta") !== triangleModule) return undefined;
  return (started.require(triangleModule) as Triangle).branches;
}
// The only bundled module with pre-platform table music documents and routes.
export const legacyMusicOwner: AnyModule = coc7Module;
export const investigationRooms = { owner: coc7Module as AnyModule, collection: "coc7Scenarios" };
export const bundledModules: readonly AnyModule[] = [triangleModule, coc7Module];
