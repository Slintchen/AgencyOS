import type { FastifyBaseLogger, FastifyInstance, FastifyRequest } from "fastify";
import { Binary, type Collection, type Filter, type UpdateFilter } from "mongodb";
import { randomUUID } from "node:crypto";
import { ApiError, detectImage, type ModuleStorage } from "../sdk/index.js";
import type { Card, CardUse } from "./api.js";

/**
 * Largest accepted portrait; the contract publishes it as `x-max-file-bytes`. Clients should
 * shrink photos before uploading. The "4 MB" error text below must be changed with it: the error
 * catalogue is read from string literals.
 */
export const portraitMaxBytes = 4 * 1024 * 1024;

/** The longest the database may spend on the update that points a card at a new picture. */
const updateTimeoutMs = 30 * 1000;

/**
 * How long after its last claim a picture no card names is left alone by cleanup. This only keeps
 * cleanup from interrupting uploads that are still running; safety does not depend on it (see
 * `retire`).
 */
export const settleMs = 10 * 60 * 1000;

/** How often cleanup looks at every card, for cards that never change again. */
const sweepEveryMs = 60 * 60 * 1000;

type PortraitDoc = {
  _id: string;
  cardId: string;
  ownerId: string;
  uploadedBy: string;
  mimeType: string;
  size: number;
  data: Binary;
  createdAt: Date;
  /** When an upload last claimed the picture for its card; see `settleMs`. */
  claimedAt: Date;
};

/**
 * Hidden card field (the card view drops fields starting with `_`): counts the pictures cleanup has
 * retired from the card. It only grows; see `retire`.
 */
type Retiring = { _portraitEpoch?: number; _copyPortrait?: string };

/** Complete a seat journal after the new card exists. A new picture id belongs only to that
 * card. Player uploads/deletes cancel the pending claim, even when a retry arrives much later. */
export async function finishCopyPortrait(
  storage: ModuleStorage,
  originalId: string,
  copy: Card,
  { sourceId, id }: { sourceId: string; id: string },
) {
  const cards = storage.collection<Card & Retiring>("coc7Characters");
  const portraits = storage.collection<PortraitDoc>("coc7Portraits");
  const pending = { _id: copy._id, ownerId: copy.ownerId, _copyPortrait: id };
  if (!(await cards.findOne(pending, { projection: { _id: 1 } }))) return;
  const target = { _id: id, cardId: copy._id, ownerId: copy.ownerId };
  // A crash after storing the bytes need not depend on the original still being available.
  let picture = await portraits.findOne(target);
  if (!picture) {
    const source = await portraits.findOne({
      _id: sourceId,
      cardId: originalId,
      ownerId: copy.ownerId,
    });
    const bytes = source?.data instanceof Binary ? Buffer.from(source.data.value()) : null;
    const mimeType = bytes && bytes.length <= portraitMaxBytes && detectImage(bytes);
    if (bytes && mimeType) {
      const now = new Date();
      picture = {
        ...target,
        uploadedBy: copy.ownerId,
        mimeType,
        size: bytes.length,
        data: new Binary(bytes),
        createdAt: now,
        claimedAt: now,
      };
      await portraits.updateOne(target, { $setOnInsert: picture }, { upsert: true });
    }
  }
  if (picture) {
    // As for an upload, retirement increments the epoch before deleting the bytes. The
    // new card starts without an epoch; once retired, this claim must never name them.
    const named = {
      id,
      mimeType: picture.mimeType,
      size: picture.size,
      updatedAt: picture.createdAt,
    };
    const linked = await cards.updateOne(
      { ...pending, portrait: { $exists: false }, _portraitEpoch: { $exists: false } },
      { $set: { portrait: named }, $unset: { _copyPortrait: "" } },
    );
    if (linked.matchedCount) return;
  }
  // Missing or retired image: a plain card is valid. Never point back at the source.
  await cards.updateOne(pending, { $unset: { _copyPortrait: "" } });
}

/**
 * An investigator's picture. It is kept apart from the card so that card lists stay small,
 * and changing it leaves the card version alone: a keeper's approval of the sheet still holds.
 * Anyone who can read the card can read its portrait; its owner and platform GMs can change it,
 * also while the card is enrolled, because the picture does not affect play.
 */
export async function registerPortraits(
  app: FastifyInstance,
  storage: ModuleStorage,
  options: {
    cards: Collection<Card>;
    loadCard: (id: string, req: FastifyRequest, use?: CardUse) => Promise<Card>;
    cardView: (card: Card, userId: string) => Promise<unknown>;
    /** Tells the tables a card plays at that their room view changed. */
    cardChanged?: (cardId: string) => Promise<void>;
  },
) {
  const { loadCard, cardView } = options;
  const cardChanged = options.cardChanged ?? (async () => {});
  const cards = options.cards as unknown as Collection<Card & Retiring>;
  const portraits = storage.collection<PortraitDoc>("coc7Portraits");
  await portraits.createIndex({ cardId: 1 });
  // Reading follows the card: its owner, platform GMs, and the keeper of a scenario it is in.
  // Changing is for its owner and platform GMs; `change` skips the enrolment lock that guards
  // sheet edits, which a picture does not need.
  const accessibleCard = (req: FastifyRequest, use: "read" | "change") =>
    loadCard((req.params as { id: string }).id, req, use);

  /**
   * Deletes a picture its card does not name, and makes sure the card never will.
   *
   * Naming a picture and deleting it are decided on the same card document, atomically. An upload
   * reads the card's `_portraitEpoch` before storing its picture, and its naming update requires
   * the epoch to be unchanged. Cleanup raises the epoch, with a filter requiring the card not to
   * name the picture, before deleting it. Whichever comes first wins: once a picture is retired,
   * no upload that started before can name anything, however long it was paused or however many
   * retirements followed; uploads that start later carry pictures of their own. Returns without
   * deleting when the card names the picture.
   */
  async function retire(cardId: string, pictureId: string) {
    const raised = await cards.updateOne(
      { _id: cardId, "portrait.id": { $ne: pictureId } },
      { $inc: { _portraitEpoch: 1 } },
    );
    // Not raised: the card names the picture, so it stays, or the card is gone.
    if (raised.matchedCount === 0 && (await cards.countDocuments({ _id: cardId }, { limit: 1 })))
      return;
    await portraits.deleteOne({ _id: pictureId });
  }

  /**
   * After a change: retires the picture just replaced and the card's older leftovers (from writes
   * whose outcome was unknown). The change itself has already taken effect, so a failure here is
   * only logged and the next change or sweep tries again.
   */
  async function recycle(cardId: string, replaced: string | undefined, log: FastifyBaseLogger) {
    try {
      if (replaced) await retire(cardId, replaced);
      const leftovers = await portraits
        .find(
          { cardId, claimedAt: { $lt: new Date(Date.now() - settleMs) } },
          { projection: { _id: 1 } },
        )
        .toArray();
      for (const p of leftovers) await retire(cardId, p._id);
    } catch (error) {
      log.warn({ err: error, cardId }, "portrait cleanup failed; the next change retries it");
    }
  }

  // Leftovers of cards that never change again are collected at start-up and then every hour.
  async function sweep() {
    try {
      // Pictures a card names are skipped early; `retire` checks again atomically.
      const named = new Set(
        (
          await cards
            .find({ portrait: { $exists: true } }, { projection: { portrait: 1 } })
            .toArray()
        )
          .map((c) => c.portrait?.id)
          .filter((id) => id !== undefined),
      );
      const stale = await portraits
        .find(
          { claimedAt: { $lt: new Date(Date.now() - settleMs) } },
          { projection: { _id: 1, cardId: 1 } },
        )
        .toArray();
      for (const p of stale) if (!named.has(p._id)) await retire(p.cardId, p._id);
    } catch (error) {
      app.log.warn({ err: error }, "portrait cleanup failed; the next sweep retries it");
    }
  }
  let sweeper: NodeJS.Timeout | undefined;
  app.addHook("onReady", async () => {
    await sweep();
    sweeper = setInterval(() => void sweep(), sweepEveryMs);
    sweeper.unref();
  });
  app.addHook("onClose", async () => clearInterval(sweeper));

  app.post(
    "/api/v1/coc7/characters/:id/portrait",
    { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } },
    async (req, reply) => {
      const card: Card & Retiring = await accessibleCard(req, "change");
      // Read before the picture is stored: naming it later requires this to be unchanged.
      const epoch = card._portraitEpoch ?? 0;
      // With `throwFileSizeLimit` on (the plugin default) an oversized file throws the plugin's own
      // error, which answers REQUEST_ERROR; turned off, the file is cut short and marked
      // `truncated`, so the documented COC_PORTRAIT_TOO_LARGE can be sent.
      const part = await req.file({
        limits: { fileSize: portraitMaxBytes, files: 1 },
        throwFileSizeLimit: false,
      });
      if (!part) throw new ApiError(400, "COC_PORTRAIT", "请选择立绘图片。");
      const buffer = await part.toBuffer();
      if (part.file.truncated)
        throw new ApiError(413, "COC_PORTRAIT_TOO_LARGE", "立绘不能超过 4 MB。");
      const mimeType = detectImage(buffer);
      if (!mimeType)
        throw new ApiError(400, "COC_PORTRAIT", "立绘只支持 PNG、JPEG、WebP 和 GIF 图片。");
      const now = new Date();
      const portrait: PortraitDoc = {
        _id: randomUUID(),
        cardId: card._id,
        ownerId: card.ownerId,
        uploadedBy: req.user.id,
        mimeType,
        size: buffer.length,
        data: new Binary(buffer),
        createdAt: now,
        claimedAt: now,
      };
      // Store the picture before pointing the card at it, so the card never names a missing image.
      // If the insert's outcome is unknown, an unnamed picture may remain; cleanup collects it.
      await portraits.insertOne(portrait);
      // Claim it again right before naming it, so cleanup leaves it alone meanwhile. If the
      // insert's reply came so late that cleanup already removed it, stop here.
      const claim = await portraits.updateOne(
        { _id: portrait._id },
        { $set: { claimedAt: new Date() } },
      );
      if (claim.matchedCount === 0)
        throw new ApiError(409, "COC_PORTRAIT_RETRY", "立绘上传耗时过长，请重新上传。");
      const named = { id: portrait._id, mimeType, size: buffer.length, updatedAt: now };
      // Naming requires that nothing was retired from the card since this upload began; see
      // `retire`. The field appears with the first retirement (`$inc` from nothing gives 1).
      const filter: Filter<Card & Retiring> = {
        _id: card._id,
        _portraitEpoch: epoch === 0 ? { $exists: false } : epoch,
      };
      const update: UpdateFilter<Card & Retiring> = {
        $set: { portrait: named },
        $unset: { _copyPortrait: "" },
      };
      let updated: Card | null;
      let replaced: string | undefined;
      try {
        const before = await cards.findOneAndUpdate(filter, update, {
          returnDocument: "before",
          maxTimeMS: updateTimeoutMs,
        });
        replaced = before?.portrait?.id;
        updated = before && { ...before, portrait: named };
      } catch (error) {
        // An error does not say whether the update happened, or whether it still will. The
        // picture is never deleted here: if the card already names it, the upload succeeded;
        // otherwise the error is reported and cleanup decides later, safely, through `retire`.
        const after = await cards.findOne({ _id: card._id }).catch(() => null);
        if (after?.portrait?.id !== portrait._id) throw error;
        // Which picture the update replaced is unknown; cleanup finds it as a leftover.
        updated = after;
      }
      if (!updated) {
        const exists = await cards.countDocuments({ _id: card._id }, { limit: 1 });
        // Cleanup retired a picture of this card since the upload began: try again.
        if (exists) throw new ApiError(409, "COC_PORTRAIT_RETRY", "立绘上传耗时过长，请重新上传。");
        // The card disappeared after the access check, so nothing can name this picture.
        await portraits.deleteOne({ _id: portrait._id }).catch(() => undefined);
        throw new ApiError(404, "COC_CARD", "调查员档案不存在。");
      }
      await recycle(card._id, replaced, req.log);
      await cardChanged(updated._id);
      return reply.code(201).send({ data: await cardView(updated, req.user.id) });
    },
  );

  app.delete("/api/v1/coc7/characters/:id/portrait", async (req) => {
    const card = await accessibleCard(req, "change");
    const before = await cards.findOneAndUpdate(
      { _id: card._id },
      { $unset: { portrait: "", _copyPortrait: "" } },
      { returnDocument: "before" },
    );
    if (!before) throw new ApiError(404, "COC_CARD", "调查员档案不存在。");
    await recycle(card._id, before.portrait?.id, req.log);
    await cardChanged(before._id);
    return { data: await cardView({ ...before, portrait: undefined }, req.user.id) };
  });

  app.get("/api/v1/coc7/characters/:id/portrait", async (req, reply) => {
    const card = await accessibleCard(req, "read");
    const image = card.portrait && (await portraits.findOne({ _id: card.portrait.id }));
    // Bytes, not the JSON envelope: clients read the media type, as for room images.
    if (!image) throw new ApiError(404, "COC_PORTRAIT_NOT_FOUND", "这名调查员还没有立绘。");
    return reply
      .type(image.mimeType)
      .header("Content-Length", image.size)
      .header("X-Content-Type-Options", "nosniff")
      .header("Cache-Control", "private, no-store")
      .header("Vary", "Authorization")
      .send(Buffer.from(image.data.value()));
  });
}
