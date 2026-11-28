import type { FastifyInstance } from "fastify";
import { ApiError } from "./platform/errors.js";
import type { AnyModule, ModuleRegistry } from "./sdk/index.js";

export type PublishedContract = {
  paths: Record<string, Record<string, unknown>>;
};

export class RulesUnavailable extends ApiError {
  constructor(module: Pick<AnyModule, "name">) {
    super(503, "INTERNAL_ERROR", `${module.name}暂不可用，请稍后重试。`);
  }
}

/** The modules that started, and what each one's `register` returned. */
export function startedModules() {
  const started = new Map<string, unknown>();
  return {
    ready: (module: AnyModule) => started.has(module.id),
    /** The module's instance; a 503 naming the module when it did not start. */
    require(module: AnyModule): unknown {
      if (!started.has(module.id)) throw new RulesUnavailable(module);
      return started.get(module.id);
    },
    /** Starts a module. A failure is logged and leaves the module unavailable. */
    async start(app: FastifyInstance, module: AnyModule, start: () => Promise<unknown>) {
      try {
        started.set(module.id, await start());
      } catch (err) {
        app.log.error({ err, module: module.id }, "Rules module did not initialize");
      }
    },
  };
}

const httpMethods = ["GET", "POST", "PATCH", "PUT", "DELETE"] as const;

// Initialization may stop after some handlers were attached. All such handlers are gated,
// and any contracted routes that were never attached get the same unavailable response.
export function registerUnavailableRoutes(
  app: FastifyInstance,
  contract: PublishedContract,
  registry: ModuleRegistry,
  ready: (module: AnyModule) => boolean,
) {
  for (const [path, operations] of Object.entries(contract.paths)) {
    const url = "/api/v1" + path.replace(/\{([^}]+)\}/g, ":$1");
    const module = registry.forRoute(url);
    if (!module || ready(module)) continue;
    for (const method of httpMethods) {
      if (Object.hasOwn(operations, method.toLowerCase()) && !app.hasRoute({ method, url }))
        app.route({
          method,
          url,
          async handler() {
            throw new RulesUnavailable(module);
          },
        });
    }
  }
}
