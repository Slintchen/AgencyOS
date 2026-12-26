import type { Collection } from "mongodb";
import type { Card, Scenario } from "./api.js";
import { scenarioSeats } from "./closed-access.js";

type Seat = { role: "keeper" | "player"; status: Scenario["status"] };
type Overview = {
  counts: { _id: Seat; total: number }[];
  recent: (Seat & Pick<Scenario, "title" | "era" | "keeperName"> & { id: string })[];
};

export async function personalStatistics(
  cards: Collection<Card>,
  scenarios: Collection<Scenario>,
  userId: string,
) {
  const [characters, overview] = await Promise.all([
    cards.countDocuments({ ownerId: userId }),
    scenarios
      .aggregate<Overview>([
        // Only current seats count. `playedBy` also contains withdrawn applications, and
        // `createdBy` can be a former keeper. GM observation grants neither seat.
        { $match: { $or: scenarioSeats(userId) } },
        {
          $project: {
            title: 1,
            era: 1,
            keeperName: 1,
            createdAt: 1,
            status: 1,
            role: { $cond: [{ $eq: ["$keeperId", { $literal: userId }] }, "keeper", "player"] },
          },
        },
        {
          $facet: {
            counts: [{ $group: { _id: { role: "$role", status: "$status" }, total: { $sum: 1 } } }],
            recent: [
              { $sort: { createdAt: -1, _id: -1 } },
              { $limit: 6 },
              {
                $project: {
                  _id: 0,
                  id: "$_id",
                  title: 1,
                  era: 1,
                  keeperName: 1,
                  status: 1,
                  role: 1,
                },
              },
            ],
          },
        },
      ])
      .next(),
  ]);
  const stats = { characters, hosted: 0, played: 0, enrolled: 0, active: 0, completed: 0 };
  for (const { _id: seat, total } of overview?.counts ?? []) {
    if (seat.status === "recruiting") {
      if (seat.role === "player") stats.enrolled += total;
    } else {
      stats[seat.status] += total;
      stats[seat.role === "keeper" ? "hosted" : "played"] += total;
    }
  }
  return { ...stats, recent: overview?.recent ?? [] };
}
