import type { FastifyInstance } from "fastify";
import type { Db } from "mongodb";
import { randomInt } from "node:crypto";
import { z } from "zod";

// User-supplied AgencyOS copy, independent of the source rulebook.
const quotes = [
  { id: "agency-01", text: "流程不会犯错，犯错的永远是执行流程的人。", author: "艾达·罗森" },
  { id: "agency-02", text: "成长，是学会从容面对所有意料之外。", author: "马库斯·里德" },
  { id: "agency-03", text: "认清能力的边界，才能释放更大的价值。", author: "西奥多·格兰特" },
  {
    id: "agency-04",
    text: "每一次任务的圆满闭环，都是对全局稳定的加固。",
    author: "全球项目运营中心总监",
  },
  { id: "agency-05", text: "稳定，是一切美好事物的基石。", author: "哈兰·三角" },
  { id: "agency-06", text: "世界的稳固，藏在那些不被言说的坚守里。", author: "哈兰·三角" },
  { id: "agency-07", text: "最了不起的成就，是让一切看起来都平凡如常。", author: "莉娜·霍尔" },
  {
    id: "agency-08",
    text: "我们接住每一次意外，世界就多一分安稳。",
    author: "终身荣誉员工 阿曼达·斯科特",
  },
  { id: "agency-09", text: "走得越深，越要记得来时的方向。", author: "三级外勤专员 艾琳·沃克" },
  { id: "agency-10", text: "每次准时到场，都可以让世界更稳定一分。", author: "CEO Mr.Wang" },
];
const rotation = { intervalMs: 8000, transitionMs: 700, effect: "scramble" as const };
type QuoteDoc = { _id: string; text: string; author: string; order: number };

export async function registerQuotes(app: FastifyInstance, db: Db) {
  const collection = db.collection<QuoteDoc>("agencyQuotes");
  await collection.bulkWrite(
    quotes.map((quote, order) => ({
      updateOne: {
        filter: { _id: quote.id },
        update: { $set: { text: quote.text, author: quote.author, order } },
        upsert: true,
      },
    })),
  );
  const readQuotes = async () => {
    const docs = await collection
      .find({ _id: { $in: quotes.map((q) => q.id) } })
      .sort({ order: 1 })
      .toArray();
    return docs.map(({ _id, text, author }) => ({ id: _id, text, author }));
  };
  app.get("/api/v1/auth/quotes", async (_req, reply) => {
    reply.header("Cache-Control", "public, max-age=300");
    return { data: { items: await readQuotes(), rotation } };
  });
  app.get("/api/v1/auth/quotes/random", async (req, reply) => {
    const { exclude } = z
      .object({ exclude: z.string().max(64).optional() })
      .strict()
      .parse(req.query);
    const items = await readQuotes();
    const candidates = items.filter((q) => q.id !== exclude);
    reply.header("Cache-Control", "no-store");
    return { data: { quote: candidates[randomInt(candidates.length)], rotation } };
  });
}
