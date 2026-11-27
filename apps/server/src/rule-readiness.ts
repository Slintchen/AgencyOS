import type { FastifyInstance } from "fastify";
import { ApiError } from "./platform/errors.js";

// Adding a module here makes the compiler point at every per-module table and branch.
export const rulesModules = ["ta", "coc7"] as const;
export type RulesModule = (typeof rulesModules)[number];
export type PublishedContract = {
  paths: Record<string, Record<string, unknown>>;
};

const labels: Record<RulesModule, string> = { ta: "三角机构", coc7: "直面深渊（CoC7）" };

export class RulesUnavailable extends ApiError {
  constructor(module: RulesModule) {
    super(503, "INTERNAL_ERROR", `${labels[module]}暂不可用，请稍后重试。`);
  }
}

export function requireRules<T>(module: RulesModule, value: T | undefined): T {
  if (value === undefined) throw new RulesUnavailable(module);
  return value;
}

export async function initializeRules<T>(
  app: FastifyInstance,
  module: RulesModule,
  start: () => Promise<T>,
): Promise<T | undefined> {
  try {
    return await start();
  } catch (err) {
    app.log.error({ err, module }, "Rules module did not initialize");
    return undefined;
  }
}

export function rulesForRoute(url: string | undefined): RulesModule | undefined {
  if (/^\/api\/v1\/coc7(?:\/|$)/.test(url ?? "")) return "coc7";
  if (
    /^\/api\/v1\/(?:catalog|dashboard|archives|documents|characters|gm\/characters|missions|rooms|media)(?:\/|$)/.test(
      url ?? "",
    )
  )
    return "ta";
}

const httpMethods = ["GET", "POST", "PATCH", "PUT", "DELETE"] as const;

// Initialization may stop after some handlers were attached. All such handlers are gated,
// and any contracted routes that were never attached get the same unavailable response.
export function registerUnavailableRoutes(
  app: FastifyInstance,
  contract: PublishedContract,
  ready: Record<RulesModule, boolean>,
) {
  for (const [path, operations] of Object.entries(contract.paths)) {
    const url = "/api/v1" + path.replace(/\{([^}]+)\}/g, ":$1");
    const module = rulesForRoute(url);
    if (!module || ready[module]) continue;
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
