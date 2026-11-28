import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AnyModule, ModuleRegistry } from "./sdk/index.js";

/** The modules offering an offline snapshot, in registry order. */
export const offlineModules = (modules: readonly AnyModule[]) =>
  modules.filter((m) => m.offline).map((m) => m.id);

type OfflineOptions = {
  registry: ModuleRegistry;
  /** The started module, or a 503 when it is not ready. */
  instance: (module: AnyModule) => unknown;
  sessionExpiry: (sessionId: string) => Promise<Date | undefined>;
};

export function registerOffline(app: FastifyInstance, options: OfflineOptions) {
  const modules = offlineModules(options.registry.modules) as [string, ...string[]];
  // Without a module offering one there is no snapshot route, as in the contract.
  if (!modules.length) return;
  app.get("/api/v1/offline/snapshot", async (req, reply) => {
    const query = z
      .object({ module: z.enum(modules) })
      .strict()
      .parse(req.query);
    const module = options.registry.get(query.module)!;
    const user = req.user;
    const now = new Date();
    // Each module provides its own resources; the platform adds the envelope and the policy.
    const resources = await module.offline!(options.instance(module), user);
    const sessionExpiresAt = await options.sessionExpiry(req.sessionId);
    const expiresAt = new Date(
      Math.min(now.getTime() + 86400000, sessionExpiresAt?.getTime() ?? now.getTime()),
    );
    reply
      .header("Cache-Control", "private, max-age=0, must-revalidate")
      .header("Vary", "Authorization");
    return {
      data: {
        schemaVersion: 1,
        module: module.id,
        account: user,
        generatedAt: now,
        expiresAt,
        resources,
        policy: {
          readOnly: true,
          clearOnLogout: true,
          excluded: [
            "messages",
            "whispers",
            "archives",
            "documents",
            "media",
            "music",
            "npcs",
            "keeperNotes",
            "gmNotes",
          ],
        },
      },
    };
  });
}
