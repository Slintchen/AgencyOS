import { manages, branchOf } from "./branches.js";
import { type AuthUser, type ModuleStorage } from "../sdk/index.js";
import type { CharacterDoc } from "./domain.js";
import { publicCharacter } from "./views.js";

type ArcEntry = { id: string; zh: string };
type CharacterCatalog = { anomalies: ArcEntry[]; realities: ArcEntry[]; competencies: ArcEntry[] };

export function createCharacterQueries(storage: ModuleStorage, catalog: CharacterCatalog) {
  const characters = storage.collection<CharacterDoc>("characters");
  return {
    // The caller's own card; null for a platform GM who keeps none.
    async forDashboard(user: AuthUser) {
      const card = await characters.findOne(
        { branchId: branchOf(user), ownerId: user.id },
        {
          projection: {
            _id: 1,
            name: 1,
            codename: 1,
            agencyTitle: 1,
            agencyStanding: 1,
            anomaly: 1,
            reality: 1,
            competency: 1,
            commendations: 1,
            demerits: 1,
            timeBudget: 1,
            qualities: 1,
          },
        },
      );
      const qa = Object.values(card?.qualities ?? {});
      return card
        ? {
            id: card._id,
            name: card.name,
            codename: card.codename,
            agencyTitle: card.agencyTitle,
            agencyStanding: card.agencyStanding,
            anomaly: card.anomaly,
            reality: card.reality,
            competency: card.competency,
            commendations: card.commendations,
            demerits: card.demerits,
            anomalyName: catalog.anomalies.find((a) => a.id === card.anomaly)?.zh ?? card.anomaly,
            realityName: catalog.realities.find((a) => a.id === card.reality)?.zh ?? card.reality,
            competencyName:
              catalog.competencies.find((a) => a.id === card.competency)?.zh ?? card.competency,
            timeRemaining: Math.max(0, card.timeBudget ?? 0),
            qaCurrent: qa.reduce((sum, q) => sum + q.current, 0),
            qaMax: qa.reduce((sum, q) => sum + q.max, 0),
            needsSetup:
              !card.anomaly || !card.reality || !card.competency || !qa.some((q) => q.max > 0),
          }
        : null;
    },

    async offlineCards(user: AuthUser) {
      const cards = await characters
        .find({ branchId: branchOf(user), ...(manages(user) ? {} : { ownerId: user.id }) })
        .limit(500)
        .toArray();
      return cards.map(publicCharacter);
    },
  };
}
