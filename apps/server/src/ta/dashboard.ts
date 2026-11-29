import type { FastifyInstance } from "fastify";
import type { createAnnouncementQueries } from "../announcements.js";
import type { createCharacterQueries } from "./character-queries.js";
import type { AuthUser } from "./domain.js";
import type { createMailQueries } from "../mail.js";
import type { createMissionQueries } from "./mission-queries.js";

type DashboardQueries = {
  character: Pick<ReturnType<typeof createCharacterQueries>, "forDashboard">;
  mission: Pick<ReturnType<typeof createMissionQueries>, "forDashboard">;
  mail: ReturnType<typeof createMailQueries>;
  announcement: ReturnType<typeof createAnnouncementQueries>;
  employeeCount: (user: AuthUser) => Promise<number>;
};

const previewLimit = 5;

export function registerDashboard(app: FastifyInstance, queries: DashboardQueries) {
  app.get("/api/v1/dashboard", async (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const user = req.user;
    const [mission, mail, announcements, employeeCount, character] = await Promise.all([
      queries.mission.forDashboard(user, previewLimit),
      queries.mail.unreadPreview(user.id, previewLimit),
      queries.announcement.forDashboard(user, previewLimit),
      queries.employeeCount(user),
      queries.character.forDashboard(user),
    ]);
    return {
      data: {
        role: user.role,
        generatedAt: new Date(),
        stats: {
          ...mission.stats,
          unreadMail: mail.unreadCount,
          pendingAnnouncements: announcements.pendingCount,
          employeeCount,
        },
        character,
        mail,
        announcements,
        missions: mission.missions,
        tasks: mission.tasks,
      },
    };
  });
}
