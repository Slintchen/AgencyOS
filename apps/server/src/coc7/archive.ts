import { createReadStream } from "node:fs";
import { appendFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { crc32 } from "node:zlib";
import { Binary, type Filter } from "mongodb";
import { ApiError, detectImage, project, type ModuleStorage } from "../sdk/index.js";
import type { Message, Scenario } from "./api.js";
import { ArchiveZip } from "./archive-zip.js";
import { frozenMythosSheets } from "./snapshot.js";
import { studioRecap, studioRecapEntries } from "./studio-recap.js";
import { rollFields } from "./views.js";
import { whisperExportFilter, type whisperExportText } from "./whisper.js";

type Whisper = Parameters<typeof whisperExportText>[0];

// An image and its caption must come from the same read, including after a retraction.
// Stream each image immediately. Spool only the two text entries, in a private directory,
// so we can supply their sizes and CRCs without holding the transcript in memory.
class TextEntry {
  private pending = "";
  private size = 0;
  private crc = 0;
  constructor(private path: string) {}
  async append(text: string) {
    this.pending += text;
    if (this.pending.length >= 65536) await this.flush();
  }
  private async flush() {
    if (!this.pending) return;
    const bytes = Buffer.from(this.pending);
    this.pending = "";
    await appendFile(this.path, bytes, { mode: 0o600 });
    this.size += bytes.length;
    this.crc = crc32(bytes, this.crc);
  }
  async *emit(zip: ArchiveZip, name: string) {
    await this.flush();
    yield zip.entry(name, this.size, this.crc);
    yield* createReadStream(this.path);
  }
}

function html(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function introduction(s: Scenario, secrets: boolean) {
  const scope =
    s.status !== "completed"
      ? "调查尚未结束，不含私聊。"
      : secrets
        ? "包含本剧本全部私聊。"
        : "仅含本人参与的私聊。";
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self' file:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${html(s.title)} · 调查记录</title>
<style>
body{max-width:52rem;margin:2rem auto;padding:0 1rem;background:#f7f1e2;color:#2f271f;line-height:1.7;overflow-wrap:anywhere}
article{border-top:1px solid #cfbf9f;padding:1rem 0;content-visibility:auto;contain-intrinsic-size:auto 7rem}
small,time,footer{color:#635641} b,a{color:#7e3023} time{font:small monospace}
p,pre{white-space:pre-wrap;margin:.35rem 0} img{display:block;max-width:100%;max-height:80vh}
pre{background:#ede3ca;padding:.75rem} footer{border-top:2px solid #635641;padding:1rem 0}
</style><body><header><small>CoC7 · 调查记录</small><h1>${html(s.title)}</h1>
<p>按导出者可见范围收录。${scope}时间为 UTC。请妥善保管，勿随意转发。</p>
<p>请完整解压后阅读。<a href="missing.txt">查看图片缺件清单</a></p></header><main>\n`;
}

function article(m: Message | Whisper, privateLine: boolean, attachment: string) {
  const tag =
    "recipientName" in m
      ? `私聊 → ${m.recipientName}`
      : m.scene
        ? `场景：${m.scene.name}`
        : m.faction
          ? `阵营：${m.faction}`
          : "全桌";
  const keeper = "visibility" in m && m.visibility === "keeper" ? "仅守密人 · " : "";
  const body = m.retractedAt ? "消息已撤回" : m.content;
  const roll =
    !m.retractedAt && m.roll
      ? `<pre>${html(JSON.stringify(project(m.roll, rollFields)))}</pre>`
      : "";
  return `<article id="${privateLine ? "w" : "m"}-${html(m._id)}"><time>${m.createdAt.toISOString()}</time> <small>${keeper}${html(tag)}</small> <b>${html(m.author)}</b><p>${html(body)}</p>${roll}${attachment}</article>\n`;
}

async function appendRecap(index: TextEntry, s: Scenario, userId: string) {
  const recap = studioRecap(s, userId);
  if (!recap) return;
  await index.append("<section><h2>工作室 · 结团复盘</h2>\n");
  for (const { createdAt, label, name, detail } of studioRecapEntries(recap)) {
    await index.append(
      `<article><time>${html(createdAt)}</time> <small>${html(label)}</small> <b>${html(name)}</b>` +
        (detail ? `<p>${html(detail)}</p>` : "") +
        "</article>\n",
    );
  }
  await index.append("</section>\n");
}

// Only known fields, never a serialized sheet, private rulings, progress or operation IDs.
async function appendLibrary(index: TextEntry, scenario: Scenario, userId: string) {
  for (const { name, entries } of frozenMythosSheets(scenario, userId)) {
    if (!entries.length) continue;
    await index.append(`<section><h2>${html(name)} · 秘传与典籍（结团时已知）</h2>\n`);
    for (const entry of entries) {
      const details = [
        ["分类", entry.category],
        ["耗时", entry.time],
        ["MP", entry.mpSpend],
        ["HP", entry.hpCost],
        ["POW", entry.powCost],
        ["SAN", entry.sanCost],
        ["初读神话增量", entry.cmiInitial],
        ["通读神话增量", entry.cmiFull],
        ["神话评级", entry.mythosRating],
      ]
        .filter(([, value]) => value !== undefined && value !== "")
        .map(([label, value]) => `${label}：${html(String(value))}`)
        .join(" · ");
      await index.append(
        `<article><h3>${entry.kind === "spell" ? "法术" : "典籍"} · ${html(entry.name)}</h3>` +
          (details ? `<small>${details}</small>` : "") +
          (entry.summary ? `<p>${html(entry.summary)}</p>` : "") +
          "</article>\n",
      );
    }
    await index.append("</section>\n");
  }
}

function photo(m: Message) {
  const data = m.image?.data;
  const bytes = data instanceof Binary ? Buffer.from(data.value()) : data;
  if (!Buffer.isBuffer(bytes) || !/^[a-zA-Z0-9_-]{1,128}$/.test(m._id)) return;
  const mime = detectImage(bytes);
  if (!mime || mime !== m.image?.mime) return;
  // Also reject obvious truncations, without decoding untrusted pixel data into memory.
  switch (mime) {
    case "image/png":
      if (
        bytes.length < 57 ||
        bytes.toString("ascii", 12, 16) !== "IHDR" ||
        !bytes.subarray(-12).equals(Buffer.from("0000000049454e44ae426082", "hex"))
      )
        return;
      break;
    case "image/jpeg":
      if (bytes.length < 12 || bytes.lastIndexOf(Buffer.from([255, 217])) < 3) return;
      break;
    case "image/gif":
      if (bytes.length < 26 || bytes.at(-1) !== 0x3b) return;
      break;
    case "image/webp":
      if (bytes.length < 20 || bytes.readUInt32LE(4) + 8 > bytes.length) return;
      break;
    default:
      return;
  }
  return { bytes, path: `images/${m._id}.${mime === "image/jpeg" ? "jpg" : mime.slice(6)}` };
}

/** Stable chronological merge, even when the two collections share an operation id. */
function before(a: Message, b: Whisper) {
  const delta = a.createdAt.getTime() - b.createdAt.getTime();
  return delta < 0 || (delta === 0 && a._id <= b._id);
}

export function investigationArchive(
  storage: ModuleStorage,
  s: Scenario,
  visible: Filter<Message>,
  userId: string,
  secrets: boolean,
) {
  const keeper = s.keeperId === userId;
  if (s.status === "completed" && !keeper && !s.participants.some((p) => p.userId === userId))
    throw new ApiError(403, "COC_ROOM", "仅本剧本参与者可以进入房间。");
  const allWhispers = keeper && secrets;
  async function* generate() {
    const common = { createdAt: 1, author: 1, kind: 1, content: 1, roll: 1, retractedAt: 1 };
    const sort = { createdAt: 1, _id: 1 } as const;
    const messages = storage.collection<Message>("coc7Messages").find(visible, {
      projection: { ...common, scene: 1, faction: 1, visibility: 1, image: 1 },
      sort,
      batchSize: 128,
    });
    const whispers =
      s.status === "completed"
        ? storage
            .collection<Whisper>("coc7Whispers")
            .find(whisperExportFilter(s._id, userId, allWhispers), {
              projection: { ...common, recipientName: 1 },
              sort,
              batchSize: 128,
              allowDiskUse: true,
            })
        : undefined;
    const dir = await mkdtemp(join(tmpdir(), "agency-coc7-"));
    try {
      const zip = new ArchiveZip();
      const index = new TextEntry(join(dir, "index.html"));
      const missing = new TextEntry(join(dir, "missing.txt"));
      await index.append(introduction(s, allWhispers));
      await missing.append("图片缺件清单（时间为 UTC）\n");
      let count = 0,
        images = 0,
        unavailable = 0;
      let line = await messages.next();
      let whisper = await whispers?.next();
      while (line || whisper) {
        // A text-only room can go many batches before the first yield. Stop on disconnect
        // even then; Readable.from cannot call iterator.return() until next() resolves.
        if (output.destroyed) return;
        if (line && (!whisper || before(line, whisper))) {
          let attachment = "";
          if (!line.retractedAt && line.kind === "image") {
            const file = photo(line);
            if (file) {
              yield zip.entry(file.path, file.bytes.length, crc32(file.bytes));
              yield file.bytes;
              images++;
              attachment = `<a href="${file.path}"><img loading="lazy" src="${file.path}" alt="调查图片"></a>`;
            } else {
              unavailable++;
              attachment = "<small>图片缺失或格式无效</small>";
              await missing.append(
                `${line.createdAt.toISOString()}\t${line._id}\t图片缺失或格式无效\n`,
              );
            }
          }
          await index.append(article(line, false, attachment));
          line = await messages.next();
        } else if (whisper) {
          await index.append(article(whisper, true, ""));
          whisper = await whispers?.next();
        }
        count++;
      }
      await appendRecap(index, s, userId);
      await appendLibrary(index, s, userId);
      await index.append(
        `</main><footer>共 ${count} 条记录 · ${images} 张图片 · 缺失 ${unavailable} 张</footer></body></html>\n`,
      );
      await missing.append(`共 ${unavailable} 张图片缺失或格式无效。\n`);
      yield* index.emit(zip, "index.html");
      yield* missing.emit(zip, "missing.txt");
      yield* zip.finish();
    } finally {
      await Promise.all([
        messages.close(),
        whispers?.close(),
        rm(dir, { recursive: true, force: true, maxRetries: 3 }),
      ]);
    }
  }
  const output: Readable = Readable.from(generate(), { objectMode: false });
  return output;
}
