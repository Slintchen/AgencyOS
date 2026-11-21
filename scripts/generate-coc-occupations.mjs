import fs from "node:fs";
import { pathToFileURL } from "node:url";
import { formatJson } from "./format-json.mjs";
import occupations from "../apps/server/src/coc7/occupations.json" with { type: "json" };
import skills from "../apps/server/src/coc7/skills.json" with { type: "json" };

// The source is the pinned user-supplied XLSX occupation text. Parenthesized
// lists, constrained choices and examples must not be split as ordinary skills.
const version = "coc7-occupations-v1";
const number = (s) =>
  /[六6]/.test(s)
    ? 6
    : /[五5]/.test(s)
      ? 5
      : /[四4]/.test(s)
        ? 4
        : /[三3]/.test(s)
          ? 3
          : /[两二2]/.test(s)
            ? 2
            : 1;
const aliases = {
  图书馆: "图书馆使用",
  考古: "考古学",
  自然: "自然学",
  计算机: "计算机使用",
  电工: "电气维修",
  "汽车驾驶（或运货马车）": "汽车驾驶",
  生物: "生物学",
  地质: "地质学",
  天文: "天文学",
  物理: "物理学",
  制药: "药学",
  文学: "写作",
  木工: "木匠",
  艺术: "美术",
  链锯: "电锯",
};
const families = {
  技艺: ["left-19", "left-20", "left-21"],
  科学: ["right-30", "right-31", "right-32"],
  外语: ["left-43", "left-44", "left-45"],
  格斗: ["left-33", "left-34", "left-35"],
  射击: ["left-36", "left-37", "left-38"],
  驾驶: ["right-26"],
  生存: ["right-36"],
  学问: ["right-44"],
};
// Extended lists (18.11.1, Luo v10) spell skills the way their sheets do.
const extendedNames = {
  侦察: "侦查",
  博物学: "自然学",
  动物驯养: "驯兽",
  驯养动物: "驯兽",
  领航: "导航",
  取悦: "魅惑",
  骑术: "骑乘",
  重型机械操作: "操作重型机械",
  重型机械: "操作重型机械",
  计算使用: "计算机使用",
  电脑: "计算机使用",
  斗殴: "格斗（斗殴）",
};
const optionsOf = (id) => skills.find((s) => s.id === id).options.map((o) => o.name);
const craftOptions = optionsOf("left-19"),
  scienceOptions = optionsOf("right-30");
/** One extended-list token in the spelling the core parser understands. */
function normalize(raw) {
  let t = raw
    .replace(/[Ωω\s　①②③]/g, "")
    .replace(/\(/g, "（")
    .replace(/\)/g, "）")
    .replace(/[。；;，,]$/, "");
  t = t.replace(/^(艺术及手艺|艺术\/工艺|艺术\/|手工艺|手艺|工艺|艺术)(?=（|$)/, "技艺");
  t = t.replace(/^其他语言/, "外语").replace(/^学识/, "学问");
  // 格斗：斗殴、生存：（极地）、技艺表演 → 格斗（斗殴）…
  t = t.replace(
    /^(技艺|科学|外语|格斗|射击|驾驶|生存|学问)[:：]?（?([^（）:：]+?)）?$/,
    (_, family, content) => `${family}（${content}）`,
  );
  t = extendedNames[t] ?? t;
  if (craftOptions.includes(t)) return `技艺（${t}）`;
  if (scienceOptions.includes(t)) return `科学（${t}）`;
  if (/^.{1,6}语$/.test(t) && t !== "母语" && t !== "外语") return `外语（${t}）`;
  return t;
}
const freePattern =
  /^(?:任意)?(?:其他)?[一两二三四]项?其他|^任[一两二三四]种其他|^[一两二三四]项其他|^任意其他[一两二三四]项|^任意[一两二三四]项其他/;
function split(text, separators = "，、") {
  let depth = 0,
    part = "",
    parts = [];
  for (const c of text) {
    if ("（(".includes(c)) depth++;
    if ("）)".includes(c)) depth--;
    if (!depth && separators.includes(c) && !(c === "、" && freePattern.test(part))) {
      if (part) parts.push(part);
      part = "";
    } else part += c;
  }
  if (part) parts.push(part);
  return parts;
}
export function build(o) {
  // Extended occupations (they carry `book`) come from less regular sheet text: tokens
  // the platform cannot map become noted free slots instead of failing the build.
  const lenient = !!o.book;
  const fixed = [],
    choices = [],
    counters = {},
    notes = [],
    unknown = [];
  let free = 0;
  function ref(raw) {
    const token = lenient ? normalize(raw) : raw.trim().replace(/[。；;]$/, "");
    if (token === "语言") return [{ ...named("母语") }, { ...named("外语") }];
    const match = token.match(/^(技艺|科学|外语|格斗|射击|驾驶|生存|学问)(?:[（(](.*)[）)])?$/);
    if (!match) return [named(token)];
    const [, family, content = ""] = match,
      ids = families[family],
      index = counters[family] ?? 0;
    const id = ids[index];
    if (!id) throw new Error(o.id + " insufficient slots: " + family);
    counters[family] = index + 1;
    let value = content.replace(/[。；]$/, "");
    if (family === "驾驶" && value === "船") value = "船舶";
    const wildcard =
      /任|如|等|类似|表演类|乐器/.test(value) || (lenient && /欧洲|亚洲|多种|其他/.test(value));
    let specialties;
    if (!wildcard && value.includes("或"))
      specialties = split(value, "或").map((x) => aliases[x] ?? x);
    const specialty = !wildcard && !specialties && value ? (aliases[value] ?? value) : undefined;
    return [
      {
        id,
        label: family + (value ? "（" + value + "）" : ""),
        ...(specialty ? { specialty } : {}),
        ...(specialties ? { specialties } : {}),
        ...(wildcard || !value ? { flexible: true } : {}),
      },
    ];
  }
  function named(name) {
    const canonical = aliases[name] ?? name;
    const def = skills.find((s) => s.name === canonical);
    if (!def) throw new Error(o.id + " unknown skill " + name);
    return { id: def.id, label: canonical };
  }
  function group(label, count, options) {
    choices.push({ key: "choice-" + choices.length, label, count, options });
  }
  let source = o.skills.split("※")[0].replace(/[。]$/, "");
  if (o.skills.includes("※")) notes.push(o.skills.slice(o.skills.indexOf("※")));
  source = source.replace("侦查和下面的一种个人特长：汽车驾驶或骑乘", "侦查，汽车驾驶或骑乘");
  if (lenient) source = source.replace(/侦[查察]和下面的一种个人特长[：:]/, "侦查，");
  const special = source.match(/^(.*?)(下面任选[一两二三四]项[：:])(.*)$/);
  const tokens = split(
    special ? special[1].replace(/[，、]$/, "") : source,
    lenient ? "，、,；;" : "，、",
  );
  for (const raw of tokens) {
    let token = raw;
    if (lenient) {
      // "心理学。(用一到两种外语取代前面两种技能)": keep the remark as a note.
      const [head, ...remark] = raw.split("。");
      if (remark.join("").trim()) notes.push(raw);
      token = normalize(head);
      const many = token.match(/^(技艺|科学|外语|格斗|射击)（任意?([一两二三四])项(?:其他)?）$/);
      const listed =
        !/如|等|类/.test(token) && token.match(/^(技艺|外语|格斗|射击)（([^）]+[，、][^）]+)）$/);
      // "（攀爬、游泳）中的一种" / "以及从以下任选两种：（…）" / "以及从以下中最多选取三个：（…）"
      const inList = token.match(/^（(.+)）中的([一两二三四])种$/),
        fromList = token.match(
          /^(?:以及)?从以下中?(?:任选|最多选取)([一两二三四五六])[种个项][：:]（(.+)）$/,
        );
      const pick = inList
        ? { list: inList[1], count: number(inList[2]) }
        : fromList
          ? { list: fromList[2], count: number(fromList[1]) }
          : null;
      if (/作为个人专长$/.test(token)) {
        notes.push(`“${token}”属于个人兴趣，不计入本职技能。`);
        continue;
      }
      if (/^任意.*?[一两二三四五六]项.*特长$/.test(token) && !freePattern.test(token)) {
        free += number(token);
        continue;
      }
      if (pick) {
        const options = [],
          missing = [];
        for (const part of split(pick.list, "，、,"))
          try {
            options.push(...ref(part));
          } catch {
            missing.push(part);
          }
        group(token, Math.min(pick.count, options.length), options);
        if (missing.length) notes.push(`“${token}”中平台技能表没有：${missing.join("、")}。`);
        continue;
      }
      try {
        if (many) {
          for (let i = 0; i < number(many[2]); i++) fixed.push(...ref(`${many[1]}（任一）`));
          continue;
        }
        if (listed) {
          // 技艺（书法，另任一）: one slot per listed specialty.
          for (const part of split(listed[2]))
            fixed.push(...ref(`${listed[1]}（${/另?任[一意]/.test(part) ? "任一" : part}）`));
          continue;
        }
        if (
          !freePattern.test(token) &&
          /^[一两二三四]项.*技能$/.test(token) &&
          !/社交技能/.test(token)
        ) {
          free += number(token);
          notes.push(`“${token}”按任选计。`);
          continue;
        }
      } catch {
        free += 1;
        unknown.push(raw.trim());
        continue;
      }
    }
    try {
      if (freePattern.test(token)) {
        free += number(token);
        continue;
      }
      if (token === "三个学习的专业") {
        free += 3;
        notes.push("三个学习专业由玩家选择并交守密人核对。");
        continue;
      }
      if (/^任意[一两二三四]项科学专业领域/.test(token)) {
        for (let i = 0; i < number(token); i++) fixed.push(...ref("科学（任一）"));
        continue;
      }
      if (/^[一两二三四]项社交技能/.test(token)) {
        group(token, number(token), ["魅惑", "话术", "恐吓", "说服"].map(named));
        continue;
      }
      if (token === "科学（化学和任意两项）") {
        fixed.push(...ref("科学（化学）"), ...ref("科学（任一）"), ...ref("科学（任一）"));
        continue;
      }
      if (token === "技艺（任二）") {
        fixed.push(...ref("技艺（任一）"), ...ref("技艺（任一）"));
        continue;
      }
      const multiple = token.match(/^科学（([^）]+)）$/);
      if (multiple && /[，、]/.test(multiple[1])) {
        for (const subject of split(multiple[1])) fixed.push(...ref("科学（" + subject + "）"));
        continue;
      }
      const alternatives = split(token, "或");
      if (alternatives.length > 1) {
        group(token, 1, alternatives.flatMap(ref));
        continue;
      }
      if (token === "语言（母语或外语）" || token === "语言") {
        group(token, 1, [named("母语"), ...ref("外语")]);
        continue;
      }
      const values = ref(token);
      fixed.push(...values);
    } catch (e) {
      if (!lenient) throw e;
      free += 1;
      unknown.push(raw.trim());
    }
  }
  if (special)
    group(
      special[2] + special[3],
      number(special[2]),
      split(special[3].replace(/[。]$/, "")).flatMap(ref),
    );
  const total = fixed.length + choices.reduce((n, c) => n + c.count, 0) + free;
  if (lenient) {
    if (unknown.length) notes.push(`平台技能表没有对应项，按任选计：${unknown.join("、")}。`);
    if (total > 8) {
      // The sheet lists more than eight; check against "up to eight of those listed".
      let excess = total - 8;
      if (fixed.length) {
        const count = Math.max(0, fixed.length - excess);
        excess -= fixed.length - count;
        choices.unshift({ key: "", label: "表格列出的本职技能", count, options: fixed.splice(0) });
      }
      const cut = Math.min(free, excess);
      free -= cut;
      excess -= cut;
      for (const c of choices) {
        const cutGroup = Math.min(c.count, excess);
        c.count -= cutGroup;
        excess -= cutGroup;
      }
      choices.forEach((c, i) => (c.key = "choice-" + i));
      notes.push(`表格列出 ${total} 项本职技能，平台按至多 8 项核对。`);
    } else if (total < 8) notes.push(`表格只列出 ${total} 项本职技能。`);
  } else if (total !== 8)
    throw new Error(
      o.id + " has " + total + " skills: " + JSON.stringify({ fixed, choices, free }),
    );
  return {
    occupationId: o.id,
    version,
    fixed,
    choices,
    free,
    source: o.source ?? "COC.XLSX.职业及经历包.G" + (Number(o.id.slice(4)) + 2),
    ...(notes.length ? { note: notes.join(" ") } : {}),
  };
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = occupations.map(build);
  fs.writeFileSync(
    new URL("../apps/server/src/coc7/occupation-templates.json", import.meta.url),
    formatJson(result),
  );
  console.log(
    `Generated ${result.length} templates (${result.filter((t) => t.note && /按任选计|平台按至多|只列出/.test(t.note)).length} extended ones carry parse notes).`,
  );
}
