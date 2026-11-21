import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";

const root = fileURLToPath(new URL("../", import.meta.url));
const source = path.join(root, "sources/yuque-xiaoxia");
const catalog = JSON.parse(await fs.readFile(path.join(source, "catalog.json"), "utf8"));
const ids = new Set();
let characters = 0;
for (const entry of catalog.docs) {
  if (!/^YQ\.\d{3}$/.test(entry.id) || ids.has(entry.id))
    throw Error(`Invalid source ID: ${entry.id}`);
  ids.add(entry.id);
  const doc = JSON.parse(
    await fs.readFile(path.join(source, "documents", entry.id + ".json"), "utf8"),
  );
  if (
    doc.id !== entry.id ||
    doc.title !== entry.title ||
    doc.url !== entry.url ||
    !doc.markdown.trim()
  )
    throw Error(`Incomplete source: ${entry.id}`);
  const digest = createHash("sha256").update(doc.markdown).digest("hex");
  if (digest !== doc.sha256) throw Error(`Source checksum mismatch: ${entry.id}`);
  if (!doc.capturedAt || Number.isNaN(Date.parse(doc.capturedAt)))
    throw Error(`Missing capture date: ${entry.id}`);
  if (!doc.url.startsWith("https://www.yuque.com/xiaoxia-heb1e/xxtrpg/"))
    throw Error(`Unexpected source: ${entry.id}`);
  characters += doc.markdown.length;
}
const terms = JSON.parse(
  await fs.readFile(path.join(root, "knowledge-base/data/terminology.json"), "utf8"),
);
for (const term of terms.terms)
  for (const id of term.sourceIds)
    if (!ids.has(id)) throw Error(`Unknown terminology source: ${id}`);
console.log(
  `Archive snapshots validated: ${ids.size} documents, ${characters} characters, ${terms.terms.length} terms.`,
);
