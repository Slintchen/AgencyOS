import type { FastifyInstance } from "fastify";
import { MongoError, type Collection, type Filter, type UpdateFilter, type WithId } from "mongodb";

const POLL_INTERVAL_MS = 1_000;
const RETRY_DELAY_MS = 5_000;
const PENDING_READ_WAIT_MS = 250;
const BATCH_SIZE = 20;

export type NotificationOutboxRecord = {
  _id: string;
  // A date means pending, null means completed, and an absent field denotes old data.
  _notificationDueAt?: Date | null;
};

export function createNotificationOutbox(app: FastifyInstance) {
  const queues: (() => Promise<void>)[] = [];
  let running: Promise<void> | undefined;
  let requested = false;
  let closing = false;
  let timer: NodeJS.Timeout | undefined;

  async function sweep() {
    do {
      requested = false;
      for (const queue of queues) {
        try {
          await queue();
        } catch (err) {
          app.log.warn({ err }, "Could not scan pending notifications");
        }
      }
    } while (requested && !closing);
  }

  function wake() {
    if (closing) return;
    requested = true;
    running ??= sweep().finally(() => {
      running = undefined;
      if (requested) wake();
    });
  }

  app.addHook("onReady", async () => {
    timer = setInterval(wake, POLL_INTERVAL_MS).unref();
    wake();
  });
  app.addHook("preClose", async () => {
    closing = true;
    clearInterval(timer);
    await running;
  });

  return {
    async waitForCurrentDelivery() {
      if (!running) return;
      let timeout: NodeJS.Timeout | undefined;
      try {
        await Promise.race([
          running,
          new Promise<void>((resolve) => {
            timeout = setTimeout(resolve, PENDING_READ_WAIT_MS);
          }),
        ]);
      } finally {
        clearTimeout(timeout);
      }
    },

    async register<T extends NotificationOutboxRecord>(
      records: Collection<T>,
      deliver: (record: WithId<T>) => Promise<void>,
    ) {
      await records.createIndex(
        { _notificationDueAt: 1, _id: 1 },
        { partialFilterExpression: { _notificationDueAt: { $type: "date" } } },
      );

      function schedule(filter: Filter<T>, dueAt: Date | null) {
        return records.updateOne(filter, {
          $set: { _notificationDueAt: dueAt },
        } as UpdateFilter<T>);
      }

      queues.push(async () => {
        const due = await records
          .find({ _notificationDueAt: { $type: "date", $lte: new Date() } } as Filter<T>)
          .sort({ _notificationDueAt: 1, _id: 1 })
          .limit(BATCH_SIZE)
          .toArray();
        for (const record of due) {
          let next: Date | null = null;
          try {
            await deliver(record);
          } catch (err) {
            app.log.warn(
              {
                errorType: err instanceof Error ? err.name : typeof err,
                errorCode: err instanceof MongoError ? err.code : undefined,
                collection: records.collectionName,
                sourceId: record._id,
              },
              "Notification delivery will retry",
            );
            next = new Date(Date.now() + RETRY_DELAY_MS);
          }
          await schedule(
            { _id: record._id, _notificationDueAt: record._notificationDueAt } as Filter<T>,
            next,
          );
        }
      });

      return {
        wake,
        async replay(record: T) {
          if (record._notificationDueAt === null) return;
          // A replay can repair an interrupted send made by an older server.
          if (record._notificationDueAt === undefined)
            await schedule(
              { _id: record._id, _notificationDueAt: { $exists: false } } as Filter<T>,
              new Date(),
            );
          wake();
        },
      };
    },
  };
}

export type NotificationOutbox = ReturnType<typeof createNotificationOutbox>;
