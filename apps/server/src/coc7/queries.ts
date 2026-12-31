import {
  isPlatformGm,
  type AuthUser,
  type ModuleStorage,
  type TableProjection,
} from "../sdk/index.js";
import type { Card, Scenario } from "./api.js";
import type { Npc } from "./npc-api.js";
import { investigationCards } from "./tactical.js";
import { snapshotCards } from "./snapshot.js";
import { visibleCardViews } from "./character-view.js";
import { listedScenarios } from "./closed-access.js";
import { historyQueries } from "./paging.js";
import { cocCatalog } from "./rules.js";

export function createCoc7Queries(storage: ModuleStorage) {
  const cards = storage.collection<Card>("coc7Characters");
  const scenarios = storage.collection<Scenario>("coc7Scenarios");
  return {
    catalog: cocCatalog,
    ...historyQueries(cards, scenarios),
    async tacticalCards(table: TableProjection) {
      const scenario = await scenarios.findOne(
        { _id: table.id },
        { projection: { participants: 1, keeperId: 1, status: 1, _snapshot: 1 } },
      );
      if (!scenario || !table.hostIds.includes(scenario.keeperId)) return [];
      const seats = (scenario.participants ?? []).filter((p) =>
        table.participantIds.includes(p.userId),
      );
      const [enrolled, npcs] = await Promise.all([
        scenario.status === "completed"
          ? snapshotCards(scenario).map((c) => ({ ...c, _id: c.id }) as Card)
          : cards
              .find(
                {
                  _id: { $in: seats.map((p) => p.characterId) },
                  "enrollmentLocks.scenarioId": table.id,
                },
                {
                  projection: {
                    ownerId: 1,
                    profile: 1,
                    stats: 1,
                    growth: 1,
                    resources: 1,
                    combatStatus: 1,
                  },
                },
              )
              .toArray(),
        storage
          .collection<Npc>("coc7Npcs")
          .find(
            { scenarioId: table.id, keeperId: scenario.keeperId },
            { projection: { name: 1, move: 1, hp: 1, hpMax: 1, combatStatus: 1 } },
          )
          .sort({ createdAt: 1 })
          .limit(500)
          .toArray(),
      ]);
      // If sealing released a lock between these reads, never project an independent live sheet.
      if (scenario.status !== "completed" && enrolled.length !== seats.length) {
        const sealed = await scenarios.findOne(
          { _id: table.id, keeperId: scenario.keeperId, status: "completed" },
          { projection: { participants: 1, status: 1, _snapshot: 1 } },
        );
        if (sealed)
          return investigationCards(
            seats,
            snapshotCards(sealed).map((c) => ({ ...c, _id: c.id }) as Card),
            npcs,
          );
      }
      return investigationCards(seats, enrolled, npcs);
    },
    async cardsForViewer(user: AuthUser) {
      const rows = await cards
        .find(isPlatformGm(user) ? {} : { ownerId: user.id })
        .sort({ createdAt: -1 })
        .limit(500)
        .toArray();
      return visibleCardViews(scenarios, rows, user.id);
    },
    async offlineBriefs(user: AuthUser) {
      const rows = await scenarios
        .find(listedScenarios(user.id), {
          projection: {
            _id: 1,
            keeperId: 1,
            keeperName: 1,
            title: 1,
            summary: 1,
            era: 1,
            scheduledAt: 1,
            startMode: 1,
            scheduledFor: 1,
            capacity: 1,
            pointBuy: 1,
            pointCap: 1,
            recommendation: 1,
            status: 1,
            version: 1,
          },
        })
        .sort({ createdAt: -1 })
        .limit(300)
        .toArray();
      return rows.map((s) => ({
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
      }));
    },
  };
}
