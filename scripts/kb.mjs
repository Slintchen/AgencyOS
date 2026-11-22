import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

// Local authoring/retrieval utility. Visibility filters are reading aids, not a server ACL.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const kb = path.join(root, "knowledge-base");
const data = path.join(kb, "data");
const sourceRoot = path.join(root, "sources", "triangle-agency-zh");
const repo = "https://github.com/p33333333333333l/triangle-agency-zh";
const books = [
  { id: "TA", name: "三角机构主规则书", relative: "最终交付_v22/triangle_agency_zh.md" },
  { id: "VAULT", name: "密库任务集", relative: "最终交付_v22/the_vault_zh.md" },
];
const read = (p) => fs.readFileSync(p, "utf8").replace(/^\uFEFF/, "");
const writeJson = (p, value) => fs.writeFileSync(p, JSON.stringify(value, null, 2) + "\n", "utf8");
const sha256 = (buffer) => crypto.createHash("sha256").update(buffer).digest("hex");
const indexPath = path.join(data, "source-index.json");
const manifestPath = path.join(data, "source-manifest.json");

function sourceUrl(relative, commit, start, end) {
  return `${repo}/blob/${commit}/${relative.split("/").map(encodeURIComponent).join("/")}#L${start}-L${end}`;
}

function build() {
  // Git would otherwise walk up to the platform checkout and record the wrong commit.
  const gitAtSource = (...args) =>
    execFileSync("git", ["-C", sourceRoot, ...args], { encoding: "utf8" }).trim();
  if (
    fs.realpathSync(gitAtSource("rev-parse", "--show-toplevel")) !== fs.realpathSync(sourceRoot)
  ) {
    throw new Error(
      "Rebuilding the index requires an independent upstream Git checkout under sources/triangle-agency-zh.",
    );
  }
  const commit = gitAtSource("rev-parse", "HEAD");
  const commitDate = gitAtSource("show", "-s", "--format=%cI", "HEAD");
  const bookPaths = books.map((book) => book.relative);
  gitAtSource("ls-files", "--error-unmatch", "--", ...bookPaths);
  try {
    gitAtSource("diff", "--quiet", "HEAD", "--", ...bookPaths);
  } catch {
    throw new Error(
      "Upstream book files differ from the pinned checkout. Restore them before rebuilding.",
    );
  }
  fs.mkdirSync(data, { recursive: true });
  const units = [];
  const sourceBooks = [];
  for (const book of books) {
    const file = `sources/triangle-agency-zh/${book.relative}`;
    const buffer = fs.readFileSync(path.join(root, file));
    const lines = buffer
      .toString("utf8")
      .replace(/^\uFEFF/, "")
      .split(/\r?\n/);
    const markers = [];
    lines.forEach((line, i) => {
      const match = line.match(/^<!-- source-file: (.+?) -->$/);
      if (match) markers.push({ at: i, original: match[1] });
    });
    sourceBooks.push({
      ...book,
      file,
      sha256: sha256(buffer),
      bytes: buffer.length,
      lines: lines.length,
      units: markers.length,
    });
    for (let m = 0; m < markers.length; m++) {
      const marker = markers[m];
      const end = m + 1 < markers.length ? markers[m + 1].at : lines.length;
      const bodyLines = lines.slice(marker.at + 1, end);
      const body = bodyLines.join("\n");
      const titleAt = bodyLines.findIndex((l) => /^# /.test(l));
      const title =
        titleAt < 0 ? path.basename(marker.original, ".md") : bodyLines[titleAt].slice(2);
      const number = path.basename(marker.original).match(/^(\d+[a-z]?)_/)[1];
      const code =
        body.match(/文档代码：`([A-Z]\d+)`/)?.[1] ?? title.match(/^([A-Z]\d+)：/)?.[1] ?? null;
      let visibility = book.id === "VAULT" || marker.original.startsWith("06_") ? "gm" : "player";
      if (marker.original.startsWith("07_")) visibility = "playwall";
      if (code === "A1" || /^33[0-5]_/.test(path.basename(marker.original))) visibility = "player";
      const start = marker.at + 2 + Math.max(0, titleAt);
      units.push({
        id: `${book.id}.${number}`,
        book: book.id,
        title,
        code,
        visibility,
        reading_gate:
          marker.original.startsWith("05_") && !marker.original.includes("/067_")
            ? "after_first_mission"
            : null,
        file,
        original_source: marker.original,
        line_start: start,
        line_end: end,
        source_pdf_pages: body.match(/(?:源 PDF 页码：|源 PDF：)\s*`([^`]+)`/)?.[1] ?? null,
        printed_pages: body.match(/(?:印刷页码：|印刷页：)\s*`([^`]+)`/)?.[1] ?? null,
        has_review_marker: /待核|暂译|视觉遮挡|源页遮挡|Playwall 遮挡/.test(body),
        permalink: sourceUrl(book.relative, commit, start, end),
        headings: bodyLines.flatMap((line, i) => {
          const heading = line.match(/^(#{1,6}) (.+)$/);
          return heading
            ? [{ level: heading[1].length, title: heading[2], line: marker.at + 2 + i }]
            : [];
        }),
      });
    }
  }
  writeJson(manifestPath, {
    schema_version: 1,
    repository: repo,
    branch: "main",
    commit,
    commit_date: commitDate,
    upstream_release: "v22",
    acquired_on: "2026-11-05",
    acquisition_method: "git clone",
    source_of_truth:
      "Chinese Markdown master files at the pinned commit; no inferred reconstruction of obscured text",
    license_notice: "sources/triangle-agency-zh/NOTICE.md",
    license_file: "sources/triangle-agency-zh/LICENSE",
    books: sourceBooks,
  });
  writeJson(indexPath, { schema_version: 1, commit, units });
  const header =
    "# 全书来源索引（含总经理及 Playwall 剧透）\n\n这是开发用索引，不可直接打包到玩家端。源 PDF 页码指母稿引用的原始英文 PDF，不是中文阅读版 PDF 页码。\n\n";
  fs.writeFileSync(
    path.join(kb, "SOURCE_INDEX.md"),
    header +
      books
        .map((b) => {
          const rows = units
            .filter((u) => u.book === b.id)
            .map(
              (u) =>
                `| ${u.id} | ${u.visibility} | ${u.code ?? "—"} | [${u.title.replaceAll("|", "／")}](${u.permalink}) | ${u.printed_pages ?? "未记载"} | ${u.line_start}–${u.line_end} |`,
            );
          return `## ${b.name}\n\n| 来源 ID | 可见范围 | 代码 | 标题与固定版本原文 | 印刷页 | 母稿行号 |\n| --- | --- | --- | --- | --- | --- |\n${rows.join("\n")}\n`;
        })
        .join("\n"),
    "utf8",
  );
  console.log(
    JSON.stringify(
      {
        commit,
        books: sourceBooks.map((b) => ({ id: b.id, units: b.units, lines: b.lines })),
        total_units: units.length,
      },
      null,
      2,
    ),
  );
}

function argsAfterCommand() {
  const args = process.argv.slice(3);
  const options = { scope: "player", unlock: new Set(), limit: 20, positionals: [] };
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--scope") options.scope = args[++i];
    else if (args[i] === "--unlock") options.unlock = new Set((args[++i] ?? "").split(","));
    else if (args[i] === "--limit") options.limit = Number(args[++i]);
    else options.positionals.push(args[i]);
  }
  if (!["player", "gm", "all"].includes(options.scope))
    throw new Error("scope must be player, gm, or all");
  if (!Number.isInteger(options.limit) || options.limit < 1)
    throw new Error("limit must be a positive integer");
  return options;
}

function allowed(u, options) {
  return (
    options.scope === "all" ||
    u.visibility === "player" ||
    (u.visibility === "gm" && options.scope === "gm") ||
    (u.code && options.unlock.has(u.code))
  );
}

function unitBody(u) {
  return read(path.join(root, u.file))
    .split(/\r?\n/)
    .slice(u.line_start - 1, u.line_end)
    .join("\n");
}

function validate() {
  const errors = [];
  const manifest = JSON.parse(read(manifestPath));
  const index = JSON.parse(read(indexPath));
  const ids = new Set(index.units.map((u) => u.id));
  if (ids.size !== index.units.length) errors.push("Duplicate source IDs");
  if (manifest.commit !== index.commit) errors.push("Manifest/index commit mismatch");
  for (const book of manifest.books) {
    if (sha256(fs.readFileSync(path.join(root, book.file))) !== book.sha256)
      errors.push(`Source changed: ${book.file}`);
  }
  for (const u of index.units) {
    if (u.line_start < 1 || u.line_end < u.line_start) errors.push(`Invalid lines: ${u.id}`);
    if (!unitBody(u).startsWith(`# ${u.title}`)) errors.push(`Source heading mismatch: ${u.id}`);
  }
  // Verify every authored source token and machine-data source reference.
  function walk(dir) {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(p);
      else if (
        /\.(md|json)$/.test(ent.name) &&
        !["source-index.json", "source-manifest.json"].includes(ent.name)
      ) {
        const body = read(p);
        for (const match of body.matchAll(/\b(?:TA\.\d{3}[a-z]?|VAULT\.\d{3})\b/g)) {
          if (!ids.has(match[0])) errors.push(`Unknown source ${match[0]} in ${p}`);
        }
        if (ent.name.endsWith(".json")) {
          try {
            JSON.parse(body);
          } catch (e) {
            errors.push(`Invalid JSON ${p}: ${e.message}`);
          }
        }
        if (ent.name.endsWith(".md")) {
          for (const link of body.matchAll(/\]\(([^)]+)\)/g)) {
            const target = link[1].split("#")[0];
            if (!target || /^[a-z][a-z\d+.-]*:/i.test(target)) continue;
            if (!fs.existsSync(path.resolve(path.dirname(p), decodeURIComponent(target))))
              errors.push(`Broken local link ${target} in ${p}`);
          }
        }
      }
    }
  }
  walk(kb);
  const arc = JSON.parse(read(path.join(data, "arc-catalog.json")));
  const qualities = new Set(arc.qualities.map((q) => q.id));
  if (qualities.size !== 9) errors.push("Expected nine distinct Qualities");
  for (const category of ["anomalies", "realities", "competencies"]) {
    if (arc[category].length !== 9) errors.push(`Expected nine ${category}`);
  }
  const abilityIds = new Set();
  for (const anomaly of arc.anomalies) {
    if (anomaly.abilities.length !== 3)
      errors.push(`Expected three initial abilities for ${anomaly.id}`);
    const source = index.units.find((u) => u.id === anomaly.sources[0]);
    const body = source ? unitBody(source) : "";
    for (const ability of anomaly.abilities) {
      if (abilityIds.has(ability.id)) errors.push(`Duplicate ability ID ${ability.id}`);
      abilityIds.add(ability.id);
      if (!qualities.has(ability.quality)) errors.push(`Unknown Quality for ${ability.id}`);
      if (!body.includes(ability.en))
        errors.push(`Ability English anchor absent in source: ${ability.id}`);
    }
  }
  if (abilityIds.size !== 27) errors.push("Expected 27 distinct initial abilities");
  for (const competency of arc.competencies) {
    if (
      competency.qa_choices.length !== 3 ||
      competency.qa_choices.some((pair) => pair.length !== 2 || pair.some((q) => !qualities.has(q)))
    )
      errors.push(`Invalid self-assessment choices: ${competency.id}`);
  }
  for (const name of ["arc-catalog.json", "core-rules.json"]) {
    if (JSON.parse(read(path.join(data, name))).source_commit !== manifest.commit)
      errors.push(`Curated source version mismatch: ${name}`);
  }
  for (const u of index.units.filter(
    (u) => u.original_source.startsWith("07_") && u.visibility === "playwall",
  )) {
    if (allowed(u, { scope: "player", unlock: new Set() }))
      errors.push(`Player filter leaked ${u.id}`);
  }
  if (errors.length) throw new Error(errors.join("\n"));
  console.log(
    `OK: ${manifest.books.length} source hashes, ${index.units.length} source units, source references, local links, JSON, 27 ARC options / 27 abilities, and local reading filters.`,
  );
}

try {
  const command = process.argv[2];
  if (command === "build") build();
  else if (command === "validate") validate();
  else if (["search", "show"].includes(command)) {
    const options = argsAfterCommand();
    const units = JSON.parse(read(indexPath)).units;
    const query = options.positionals.join(" ");
    if (!query) throw new Error("A search term, source ID, or Playwall code is required");
    if (command === "show") {
      const matches = units.filter(
        (u) => (u.id === query || u.code === query) && allowed(u, options),
      );
      if (!matches.length)
        throw new Error("No accessible match; use an explicit scope or unlock code if appropriate");
      for (const u of matches) console.log(`${u.id} | ${u.permalink}\n\n${unitBody(u)}\n`);
    } else {
      const needle = query.toLowerCase();
      const results = [];
      for (const u of units.filter((u) => allowed(u, options))) {
        const lines = unitBody(u).split("\n");
        const hits = lines.flatMap((line, i) =>
          line.toLowerCase().includes(needle)
            ? [{ line: u.line_start + i, text: line.trim() }]
            : [],
        );
        if (hits.length) {
          const score =
            (u.title.toLowerCase().includes(needle) ? 1000 : 0) +
            (u.headings.some((h) => h.title.toLowerCase().includes(needle)) ? 100 : 0) +
            Math.min(hits.length, 20) -
            (u.original_source.startsWith("00_") ? 50 : 0);
          results.push({ u, hits, score });
        }
      }
      results.sort((a, b) => b.score - a.score || a.u.line_start - b.u.line_start);
      for (const { u, hits } of results.slice(0, options.limit)) {
        console.log(
          `${u.id} | ${u.title} | ${u.visibility}\n${u.permalink}\n${hits
            .slice(0, 3)
            .map((h) => `  L${h.line}: ${h.text}`)
            .join("\n")}\n`,
        );
      }
      console.log(
        `Matched units: ${results.length}; shown: ${Math.min(results.length, options.limit)}`,
      );
    }
  } else
    console.log(
      'Usage:\n  node scripts/kb.mjs build\n  node scripts/kb.mjs validate\n  node scripts/kb.mjs search "力竭" [--scope player|gm|all] [--unlock H4,U2] [--limit 20]\n  node scripts/kb.mjs show TA.018\n  node scripts/kb.mjs show H4 --unlock H4',
    );
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
}
