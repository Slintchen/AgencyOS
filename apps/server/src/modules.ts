// The module registry: the rules modules this server runs, in this order. A new module is a
// folder with its manifest and one line here. This is the one platform file that names modules.
import { coc7Module } from "./coc7/module.js";
import type { AnyModule } from "./sdk/index.js";
import { triangleModule } from "./triangle-module.js";

export const bundledModules: readonly AnyModule[] = [triangleModule, coc7Module];
