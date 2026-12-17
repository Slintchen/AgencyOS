import type { Db, Filter } from "mongodb";
import { ApiError } from "./platform/errors.js";
import type { AuthUser, UserDoc } from "./platform/accounts.js";
import type { companyDirectory } from "./modules.js";

export const communicationsPath = (path: string) =>
  /^\/(mail|announcements|notifications)(?:\/|$)/.test(path);
export const companyRoom = (id: string, userId: string) => `company:${id}:user:${userId}`;
type Directory = NonNullable<ReturnType<typeof companyDirectory>>;
type Office = { id: string; manager: boolean };
declare module "fastify" {
  interface FastifyRequest {
    office: Office;
  }
}
export function companyCommunications(db: Db, lookup: () => Directory | undefined) {
  function directory() {
    const d = lookup();
    if (!d) throw new ApiError(503, "TA_COMMS_UNAVAILABLE", "公司通讯暂不可用。");
    return d;
  }
  // Directory lookup can throw synchronously when TA is absent. Expose that as
  // a rejection too: sockets can skip company rooms without losing the session.
  const resolve = async (u: AuthUser, id: unknown) => directory().resolve(u, id);
  async function contacts(id: string, selected?: string[], employeesOnly = false) {
    const { ids, managerId } = await directory().roster(id);
    const membership: Filter<UserDoc> =
      ids === null
        ? {}
        : id === "hq"
          ? { $or: [{ role: "gm" }, { _id: { $in: ids } }] }
          : { _id: { $in: ids } };
    const filter: Filter<UserDoc> = selected
      ? { $and: [membership, { _id: { $in: selected } }] }
      : membership;
    const users = await db
      .collection<UserDoc>("users")
      .find(filter, { projection: { _id: 1, displayName: 1, role: 1 } })
      .sort(selected || employeesOnly ? { _id: 1 } : { displayName: 1, _id: 1 })
      .toArray();
    return users
      .map((u) => ({
        id: u._id,
        displayName: u.displayName,
        role: id === "hq" ? u.role : u._id === managerId ? ("gm" as const) : ("player" as const),
      }))
      .filter((c) => !employeesOnly || c.role === "player");
  }
  return { resolve, contacts };
}
export type Communications = ReturnType<typeof companyCommunications>;

// Old mail and announcements belong to HQ. A retry key is local to its company.
export async function prepareCommunications(db: Db) {
  for (const name of ["internalMail", "announcements", "notifications", "announcementReceipts"]) {
    const col = db.collection(name);
    await col.updateMany({ branchId: { $exists: false } }, { $set: { branchId: "hq" } });
    if (name !== "internalMail" && name !== "announcements") continue;
    const actor = name === "internalMail" ? "sender.id" : "author.id";
    await col.createIndex({ branchId: 1, [actor]: 1, operationId: 1 }, { unique: true });
    for (const idx of await col.listIndexes().toArray()) {
      if (
        idx.unique &&
        idx.name &&
        idx.key[actor] === 1 &&
        idx.key.operationId === 1 &&
        Object.keys(idx.key).length === 2
      ) {
        try {
          await col.dropIndex(idx.name);
        } catch (e) {
          if ((e as { code?: number }).code !== 27) throw e;
        }
      }
    }
  }
}
