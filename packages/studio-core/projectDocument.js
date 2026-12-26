import { adaptationIssue, findAdaptation, ruleKey, ruleLabel } from "./adaptations.js";

// The Studio preview is interactive and includes IDs and destinations. A document
// is a one-way projection: build new blocks from individual text fields only.
const publicKinds = new Map([
  ["公开描述", "Public description"],
  ["人物对白", "Dialogue"],
  ["分支选择", "Choice"],
]);
const privateKinds = new Map([
  ["主持笔记", "GM notes"],
  ["演出提示", "Stage direction"],
]);
const resourceKinds = new Map([
  ["地图", "Map"],
  ["人物", "Character"],
  ["线索", "Clue"],
]);

function check(ok) {
  // Errors may surface in a handout preview. Never echo IDs or source text.
  if (!ok) throw Error("无法生成文稿，请核对受众、所选章节和资源授权。");
}

function index(items) {
  check(Array.isArray(items));
  const byId = new Map();
  for (const item of items) {
    const id = item?.id;
    check(typeof id === "string" && id.trim() && !byId.has(id));
    byId.set(id, { item, number: byId.size + 1 });
  }
  return byId;
}

function references(ids, available) {
  check(Array.isArray(ids));
  const refs = new Set();
  for (const id of ids) {
    check(available.has(id) && !refs.has(id));
    refs.add(id);
  }
  return refs;
}

// Preserve indent, soft line breaks and Unicode; make every format (including
// Word XML) see the same replacement for invalid controls and lone surrogates.
function plain(text) {
  check(typeof text === "string");
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\ud800-\udfff\ufffe\uffff]/gu, "�");
}

function heading(text, fallback) {
  return (
    plain(text)
      .replace(/[\n\t\u2028\u2029]+/gu, " ")
      .trim() || fallback
  );
}

function paragraphs(text) {
  const value = plain(text);
  return value.trim() ? value.split(/\n[ \t]*\n/) : [];
}

function section(title, paragraphs = []) {
  return { level: 2, title, paragraphs };
}

function entry(title, paragraphs) {
  return { level: 3, title, paragraphs };
}

// A local manuscript can show the author's literal values, not interpret a module's rules.
function manuscriptNotes(rules, choice, t) {
  const rule = rules.find((r) => ruleKey(r) === ruleKey(choice));
  if (!rule) return;
  const name = plain(ruleLabel(rule));
  let count = 0;
  return {
    rule,
    summary() {
      const matches = count
        ? t(`${count} 处`, count === 1 ? "1 annotation" : `${count} annotations`)
        : t("所选章节及关联人物无匹配内容", "No matches in selected chapters or linked characters");
      const status = t("仅供参考，未做规则校验", "For reference only; rules not validated");
      return `${name} · ${matches} · ${status}`;
    },
    add(blocks, item, scope, context) {
      const data = findAdaptation(item, rule);
      if (!data) return;
      check(!adaptationIssue(data, scope));
      const lines = [];
      const field = (label, value) => {
        if (value !== undefined) lines.push(label + t("：", ": ") + plain(String(value)));
      };
      if (scope === "blocks") {
        field(t("检定", "Check"), data.check);
        field(t("难度", "Difficulty"), data.difficulty);
        field(t("成功", "Success"), data.success);
        field(t("失败", "Failure"), data.failure);
      } else field(t("人物数值", "Stats"), data.stats);
      for (const { key, value } of data.fields ?? []) {
        field(t("扩展 · ", "Field · ") + plain(key), value);
      }
      const version = `v${data.version}`;
      const title = `${t("仅主持", "GM only")} · ${context} · ${name} · ${version}`;
      if (data.version !== 1) {
        lines.unshift(t("未知适配版本，仅展示原文。", "Unknown adaptation version. Text only."));
      }
      blocks.push(entry(title, lines));
      count++;
    },
  };
}

function hostHeader(project, notes, t) {
  const { info, rules } = project;
  const blocks = [];
  const facts = [];
  const fact = (key, value) => {
    const text = plain(value ?? "");
    if (text.trim()) facts.push(key + t("：", ": ") + text);
  };
  fact(t("作者", "Author"), info.author);
  fact(t("版本", "Version"), info.version);
  fact(t("语言", "Language"), info.language);
  for (const rule of notes ? [notes.rule] : rules) {
    const label = rule.primary ? t("主规则", "Primary rules") : t("规则", "Rules");
    const name =
      rule.name && rule.module
        ? `${plain(rule.name)} (${plain(rule.module)})`
        : plain(rule.name ?? rule.module);
    fact(label, rule.edition ? `${name} · ${plain(rule.edition)}` : name);
  }
  if (notes) fact(t("规则适配", "Rule adaptation"), notes.summary());
  if (facts.length) blocks.push(entry(t("剧本信息", "Manuscript details"), facts));
  const description = paragraphs(info.description ?? "");
  if (description.length) blocks.push(entry(t("简介", "Synopsis"), description));
  const outline = paragraphs(project.outline);
  if (outline.length) blocks.push(entry(t("大纲", "Outline"), outline));
  if (blocks.length) blocks.unshift(section(t("作品概览", "Overview")));
  return blocks;
}

function chapterTitle({ number, item }, host, t) {
  const title = heading(item.title, t("未命名章节", "Untitled chapter"));
  return host ? t(`第 ${number} 章 · `, `Chapter ${number} · `) + title : title;
}

function chapterText(chapter, chapters, host, notes, t) {
  const blocks = [];
  check(Array.isArray(chapter.blocks));
  for (const [index, block] of chapter.blocks.entries()) {
    const kind = block?.kind;
    const visible = publicKinds.has(kind);
    check(visible || privateKinds.has(kind));
    if (!host && !visible) continue;
    const body = paragraphs(block.text);
    const label = t(kind, (visible ? publicKinds : privateKinds).get(kind));
    const access = visible ? t("公开", "Public") : t("仅主持", "GM only");
    const markAccess = host && kind !== "公开描述";
    if (body.length) blocks.push(entry(markAccess ? `${access} · ${label}` : label, body));
    notes?.add(
      blocks,
      block,
      "blocks",
      t(`第 ${index + 1} 块 · ${label}`, `Block ${index + 1} · ${label}`),
    );
    if (host && kind === "分支选择" && (body.length || block.target)) {
      const target = chapters.get(block.target);
      blocks.push(
        entry(t("仅主持 · 分支去向", "GM only · Destination"), [
          target ? chapterTitle(target, true, t) : t("尚未指定目标章节", "No destination set"),
        ]),
      );
    }
  }
  return blocks;
}

function assetName(item, t) {
  return heading(item.name, t("未命名资源", "Untitled resource"));
}

function catalogTitle({ number, item }, t) {
  check(resourceKinds.has(item.kind));
  return `${number} · ${t(item.kind, resourceKinds.get(item.kind))} · ${assetName(item, t)}`;
}

function chapterResources(chapter, library, host, used, t) {
  const linked = references(chapter.resources, library);
  const grants = Object.hasOwn(chapter, "publicResources") ? chapter.publicResources : undefined;
  const allowed = grants === undefined ? new Set() : references(grants, linked);
  const blocks = [];
  const list = [];
  for (const ref of linked) {
    const shared = allowed.has(ref);
    if (!host && !shared) continue;
    const resource = library.get(ref);
    if (host) {
      used.add(ref);
      const access = shared ? t("本章公开", "Public here") : t("本章未授权", "Not shared here");
      list.push(`${access} · ${catalogTitle(resource, t)}`);
    } else {
      const { item } = resource;
      blocks.push(entry(t("资料 · ", "Resource · ") + assetName(item, t), paragraphs(item.detail)));
    }
  }
  if (list.length) blocks.push(entry(t("本章资源", "Chapter resources"), list));
  return blocks;
}

export function projectDocument(project, options) {
  check(options && Object.hasOwn(options, "audience") && Object.hasOwn(options, "chapterIds"));
  const { audience, chapterIds, locale = "zh" } = options;
  check(audience === "host" || audience === "player");
  check(locale === "zh" || locale === "en");
  const t = (zh, en) => (locale === "en" ? en : zh);
  const host = audience === "host";
  const chapters = index(project?.chapters);
  const selected = references(chapterIds, chapters);
  check(selected.size);
  const library = index(project.library);
  const used = new Set();
  const choice = host && Object.hasOwn(options, "adaptation") ? options.adaptation : undefined;
  const notes = choice ? manuscriptNotes(project.rules, choice, t) : undefined;
  const blocks = [];
  for (const [id, chapter] of chapters) {
    if (!selected.has(id)) continue;
    const chapterSection = section(chapterTitle(chapter, host, t));
    blocks.push(chapterSection);
    const text = chapterText(chapter.item, chapters, host, notes, t);
    const resources = chapterResources(chapter.item, library, host, used, t);
    if (!text.length && !resources.length) {
      chapterSection.paragraphs.push(
        host
          ? t("本章暂无内容。", "This chapter is empty.")
          : t("本章暂无公开内容。", "Nothing to share yet."),
      );
    }
    for (const block of text) blocks.push(block);
    for (const block of resources) blocks.push(block);
  }
  if (!host) {
    const title = t("玩家讲义", "Player handout");
    return { audience, title, fileStem: title, blocks };
  }

  const appendix = paragraphs(project.appendix);
  const full = selected.size === chapters.size;
  if (used.size || (full && library.size)) {
    const title = appendix.length
      ? t("仅主持 · 附录与资源索引", "GM only · Appendix and resource catalog")
      : t("仅主持 · 资源索引", "GM only · Resource catalog");
    blocks.push(section(title, appendix));
    for (const [id, resource] of library) {
      if (!full && !used.has(id)) continue;
      const prefix = used.has(id) ? "" : t("未关联 · 未授权 · ", "Unlinked · Not shared · ");
      blocks.push(entry(prefix + catalogTitle(resource, t), paragraphs(resource.item.detail)));
      if (used.has(id) && resource.item.kind === "人物") {
        notes?.add(blocks, resource.item, "people", assetName(resource.item, t));
      }
    }
  } else if (appendix.length) blocks.push(section(t("附录", "Appendix"), appendix));
  const label = t("主持稿", "GM manuscript");
  const name = heading(project.title, t("未命名剧本", "Untitled manuscript"));
  // A fixed prefix avoids reserved device names. Bound by code points so a
  // non-BMP title still fits comfortably in one UTF-8 filename component.
  const safe = Array.from(name.replace(/[.<>:"/\\|?*\p{Cc}\u202a-\u202e\u2066-\u2069]+/gu, "-"))
    .slice(0, 50)
    .join("");
  return {
    audience,
    title: `${label} · ${name}`,
    warning: t(
      "仅供主持使用，含剧本秘密，请勿分发给玩家。",
      "GM only. Contains spoilers. Do not share with players.",
    ),
    fileStem: `${label} - ${safe.trim()}`,
    blocks: hostHeader(project, notes, t).concat(blocks),
  };
}
