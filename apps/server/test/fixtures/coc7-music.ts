import type { ModuleStorage } from "../../src/sdk/index.js";
import { legacyMusicContext, type RegisterMusic } from "../../src/platform/music/service.js";

/** Only for isolated Fastify route tests: project the minimal scenario fixtures as live seats. */
export function musicTestRegistration(storage: Pick<ModuleStorage, "collection">): RegisterMusic {
  const owner = { id: "coc7" };
  const scenarios = storage.collection<{
    _id: string;
    status: "recruiting" | "active" | "completed";
    keeperId: string;
    participants: { userId: string }[];
  }>("coc7Scenarios");
  const context = legacyMusicContext(
    owner,
    () => owner,
    async (id) => {
      const s = await scenarios.findOne({ _id: id });
      if (!s) return null;
      return {
        module: owner.id,
        table: {
          id,
          module: owner.id,
          hostIds: [s.keeperId],
          status: s.status === "completed" ? "ended" : s.status,
        },
        of: ({ id }) => ({
          host: s.keeperId === id,
          member: s.participants.some((p) => p.userId === id),
        }),
      };
    },
  );
  return context(owner).legacyMusic!;
}
