import type { FastifyInstance } from "fastify";
import type { Db } from "mongodb";
import { z } from "zod";
import { publicCharacter, type CharacterDoc, type MissionDoc } from "./domain.js";
import { cardView, type Card, type Scenario } from "./coc7/api.js";
import { cocCatalog } from "./coc7/rules.js";

// Explicit export whitelist, never a raw database dump or private room stream.
export async function registerOffline(app: FastifyInstance, db: Db, catalog: unknown) {
  app.get("/api/v1/offline/snapshot", async (req, reply) => {
    const { module } = z
      .object({ module: z.enum(["ta", "coc7"]) })
      .strict()
      .parse(req.query);
    const gm = req.user.role === "gm",
      now = new Date();
    const resources: { path: string; value: unknown }[] = [];
    if (module === "ta") {
      resources.push({ path: "/catalog", value: catalog });
      const cards = await db
        .collection<CharacterDoc>("characters")
        .find(gm ? {} : { ownerId: req.user.id })
        .limit(500)
        .toArray();
      resources.push({
        path: gm ? "/gm/characters" : "/characters/me",
        value: gm ? cards.map(publicCharacter) : cards[0] ? publicCharacter(cards[0]) : null,
      });
      const missions = await db
        .collection<MissionDoc>("missions")
        .find(gm ? {} : { $or: [{ status: "published" }, { participantIds: req.user.id }] })
        .sort({ createdAt: -1 })
        .limit(200)
        .toArray();
      resources.push({
        path: "/missions",
        value: missions.map((m) => ({
          id: m._id,
          code: m.code,
          name: m.name,
          type: m.type,
          summary: m.summary,
          scheduledAt: m.scheduledAt,
          capacity: m.capacity,
          status: m.status,
          roomId: m.roomId,
          participantCount: m.participantIds.length,
          joined: m.participantIds.includes(req.user.id),
        })),
      });
    } else {
      resources.push({ path: "/coc7/catalog", value: cocCatalog });
      const cards = await db
        .collection<Card>("coc7Characters")
        .find(gm ? {} : { ownerId: req.user.id })
        .sort({ createdAt: -1 })
        .limit(500)
        .toArray();
      resources.push({ path: "/coc7/characters", value: cards.map(cardView) });
      const scenarios = await db
        .collection<Scenario>("coc7Scenarios")
        .find({})
        .sort({ createdAt: -1 })
        .limit(300)
        .toArray();
      resources.push({
        path: "/coc7/scenarios",
        value: scenarios.map((s) => ({
          id: s._id,
          keeperId: s.keeperId,
          keeperName: s.keeperName,
          title: s.title,
          summary: s.summary,
          era: s.era,
          scheduledAt: s.scheduledAt,
          startMode: s.startMode,
          scheduledFor: s.scheduledFor,
          capacity: s.capacity,
          pointBuy: s.pointBuy,
          pointCap: s.pointCap,
          recommendation: s.recommendation,
          status: s.status,
          version: s.version,
          participants: [],
          canStart: false,
        })),
      });
    }
    const session = await db
      .collection<{ _id: string; expiresAt: Date }>("sessions")
      .findOne({ _id: req.sessionId });
    const expiresAt = new Date(
      Math.min(now.getTime() + 86400000, session?.expiresAt.getTime() ?? now.getTime()),
    );
    reply
      .header("Cache-Control", "private, max-age=0, must-revalidate")
      .header("Vary", "Authorization");
    return {
      data: {
        schemaVersion: 1,
        module,
        account: req.user,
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
