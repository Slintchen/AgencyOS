import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { createCharacterQueries } from "./character-queries.js";
import type { createCoc7Queries } from "./coc7/queries.js";
import type { createMissionQueries } from "./mission-queries.js";
import { offlineCocCard, offlineTaCard } from "./offline-character-fields.js";

type OfflineQueries = {
  ta: () => {
    catalog: unknown;
    characterQueries: Pick<ReturnType<typeof createCharacterQueries>, "offlineCards">;
    missionQueries: Pick<ReturnType<typeof createMissionQueries>, "offlineBriefs">;
  };
  coc7: () => ReturnType<typeof createCoc7Queries>;
  sessionExpiry: (sessionId: string) => Promise<Date | undefined>;
};

export function registerOffline(app: FastifyInstance, queries: OfflineQueries) {
  app.get("/api/v1/offline/snapshot", async (req, reply) => {
    const { module } = z
      .object({ module: z.enum(["ta", "coc7"]) })
      .strict()
      .parse(req.query);
    const user = req.user;
    const now = new Date();
    const resources: { path: string; value: unknown }[] = [];
    if (module === "ta") {
      const { catalog, characterQueries, missionQueries } = queries.ta();
      const cards = (await characterQueries.offlineCards(user)).map(offlineTaCard);
      resources.push(
        { path: "/catalog", value: catalog },
        {
          path: user.role === "gm" ? "/gm/characters" : "/characters/me",
          value: user.role === "gm" ? cards : (cards[0] ?? null),
        },
        { path: "/missions", value: await missionQueries.offlineBriefs(user) },
      );
    } else {
      const coc7 = queries.coc7();
      resources.push(
        { path: "/coc7/catalog", value: coc7.catalog },
        {
          path: "/coc7/characters",
          value: (await coc7.cardsForViewer(user)).map(offlineCocCard),
        },
        { path: "/coc7/scenarios", value: await coc7.offlineBriefs() },
      );
    }
    const sessionExpiresAt = await queries.sessionExpiry(req.sessionId);
    const expiresAt = new Date(
      Math.min(now.getTime() + 86400000, sessionExpiresAt?.getTime() ?? now.getTime()),
    );
    reply
      .header("Cache-Control", "private, max-age=0, must-revalidate")
      .header("Vary", "Authorization");
    return {
      data: {
        schemaVersion: 1,
        module,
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
