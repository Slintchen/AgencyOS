import { MongoServerError, type Collection, type Db } from "mongodb";
import { z } from "zod";
import { emptyMusic, MusicError, type MusicState, type MusicTrack } from "./kernel.js";

type Receipt = { operationId: string; digest: string };
export type MusicStore = {
  read(tableId: string, operationId?: string): Promise<{ state: MusicState; receipt?: string }>;
  /** Commit exactly version - 1 → version, including the receipt, or change nothing. */
  commit(next: MusicState, receipt?: Receipt): Promise<boolean>;
  /** Only active playback and consents need recovery. Never load full playlists in a sweep. */
  pending(account?: { owner: string; provider: string }): AsyncIterable<string>;
};

export type MusicDocument<T> = Omit<
  MusicState,
  "module" | "tableId" | "queueVersion" | "tracks"
> & {
  _id: string;
  module?: string;
  queueVersion?: number;
  tracks: T[];
  _ops?: Record<string, string>;
};

const operation = z.uuid();

/** A module can supply only its own collection and lossless track mapping. The platform's
 * shared collection additionally requires the owning module on every read and write. */
export function musicCollection<T>(
  module: string,
  rows: Collection<MusicDocument<T>>,
  codec: { decode(track: T): MusicTrack; encode(track: MusicTrack): T },
  shared = false,
): MusicStore {
  const owner = shared ? { module } : { $or: [{ module: { $exists: false } }, { module }] };
  return {
    async *pending(account) {
      const match = account
        ? { "binding.owner": account.owner, "binding.provider": account.provider }
        : { $or: [{ playing: true }, { "binding.owner": { $exists: true } }] };
      for await (const row of rows.find({ $and: [owner, match] }, { projection: { _id: 1 } }))
        yield row._id;
    },
    async read(tableId, operationId) {
      const key = operationId === undefined ? null : operation.parse(operationId);
      const row = await rows.findOne(
        { _id: tableId },
        {
          projection: {
            module: 1,
            version: 1,
            queueVersion: 1,
            tracks: 1,
            currentId: 1,
            playing: 1,
            loop: 1,
            startedAt: 1,
            position: 1,
            updatedAt: 1,
            hostTerm: 1,
            moduleRevision: 1,
            sourceRevision: 1,
            binding: 1,
            closed: 1,
            ...(key && { [`_ops.${key}`]: 1 }),
          },
        },
      );
      if (!row) return { state: emptyMusic(module, tableId) };
      if ((shared || row.module !== undefined) && row.module !== module)
        throw new MusicError("unavailable");
      const { version, currentId, playing, loop, startedAt, position, updatedAt } = row;
      return {
        state: {
          module,
          tableId,
          version,
          queueVersion: row.queueVersion ?? version,
          tracks: row.tracks.map(codec.decode),
          currentId,
          playing,
          loop,
          startedAt,
          position,
          updatedAt,
          hostTerm: row.hostTerm ?? 0,
          moduleRevision: row.moduleRevision ?? null,
          ...(row.sourceRevision && { sourceRevision: row.sourceRevision }),
          binding: row.binding ?? null,
          closed: row.closed ?? false,
        },
        receipt: key ? row._ops?.[key] : undefined,
      };
    },
    async commit(next, receipt) {
      if (module !== next.module || next.version < 1) throw new MusicError("unavailable");
      const key = receipt ? `_ops.${operation.parse(receipt.operationId)}` : undefined;
      const {
        tableId,
        version,
        queueVersion,
        currentId,
        playing,
        loop,
        position,
        startedAt,
        updatedAt,
      } = next;
      try {
        const result = await rows.updateOne(
          {
            _id: tableId,
            ...owner,
            version: version - 1,
            ...(key && { [key]: { $exists: false } }),
          },
          {
            $set: {
              queueVersion,
              tracks: next.tracks.map(codec.encode),
              currentId,
              playing,
              loop,
              position,
              startedAt,
              updatedAt,
              hostTerm: next.hostTerm ?? 0,
              moduleRevision: next.moduleRevision ?? null,
              ...(next.sourceRevision && { sourceRevision: next.sourceRevision }),
              binding: next.binding ?? null,
              closed: next.closed ?? false,
              ...(key && receipt && { [key]: receipt.digest }),
            },
            $inc: { version: 1 },
          },
          { upsert: !!receipt && version === 1 },
        );
        return result.matchedCount === 1 || result.upsertedCount === 1;
      } catch (error) {
        // Two first writes raced on _id. The caller checks the winner's receipt before stale.
        if (version === 1 && error instanceof MongoServerError && error.code === 11000)
          return false;
        throw error;
      }
    },
  };
}

export function defaultMusicStore(db: Db, module: string): MusicStore {
  const track = ({ id, provider, ref, title, duration }: MusicTrack) => ({
    id,
    provider,
    ref,
    title,
    ...(duration !== undefined && { duration }),
  });
  return musicCollection(
    module,
    db.collection<MusicDocument<MusicTrack>>("tableMusicStates"),
    {
      decode: track,
      encode: track,
    },
    true,
  );
}
