import fs from "node:fs";
import occupations from "../apps/server/src/coc7/occupations.json" with { type: "json" };
import skills from "../apps/server/src/coc7/skills.json" with { type: "json" };

// The source is the pinned user-supplied XLSX occupation text. Parenthesized
// lists, constrained choices and examples must not be split as ordinary skills.
const version = "coc7-occupations-v1";
const number = (s) =>
  /[四4]/.test(s) ? 4 : /[三3]/.test(s) ? 3 : /[两二2]/.test(s) ? 2 : 1;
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
};
const freePattern =
  /^(?:任意)?(?:其他)?[一两二三四]项?其他|^任[一两二三四]种其他|^[一两二三四]项其他|^任意其他[一两二三四]项|^任意[一两二三四]项其他/;
function split(text, separators = "，、") {
  let depth = 0,
    part = "",
    parts = [];
  for (const c of text) {
    if ("（(".includes(c)) depth++;
    if ("）)".includes(c)) depth--;
    if (
      !depth &&
      separators.includes(c) &&
      !(c === "、" && freePattern.test(part))
    ) {
      if (part) parts.push(part);
      part = "";
    } else part += c;
  }
  if (part) parts.push(part);
  return parts;
}
function build(o) {
  const fixed = [],
    choices = [],
    counters = {},
    notes = [];
  let free = 0;
  function ref(raw) {
    const token = raw.trim().replace(/[。；;]$/, "");
    if (token === "语言") return [{ ...named("母语") }, { ...named("外语") }];
    const match = token.match(
      /^(技艺|科学|外语|格斗|射击|驾驶|生存)(?:[（(](.*)[）)])?$/,
    );
    if (!match) return [named(token)];
    const [, family, content = ""] = match,
      ids = families[family],
      index = counters[family] ?? 0;
    const id = ids[index];
    if (!id) throw new Error(o.id + " insufficient slots: " + family);
    counters[family] = index + 1;
    let value = content.replace(/[。；]$/, "");
    if (family === "驾驶" && value === "船") value = "船舶";
    const wildcard = /任|如|等|类似|表演类|乐器/.test(value);
    let specialties;
    if (!wildcard && value.includes("或"))
      specialties = split(value, "或").map((x) => aliases[x] ?? x);
    const specialty =
      !wildcard && !specialties && value
        ? (aliases[value] ?? value)
        : undefined;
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
  source = source.replace(
    "侦查和下面的一种个人特长：汽车驾驶或骑乘",
    "侦查，汽车驾驶或骑乘",
  );
  const special = source.match(/^(.*?)(下面任选[一两二三四]项[：:])(.*)$/);
  const tokens = split(special ? special[1].replace(/[，、]$/, "") : source);
  for (const token of tokens) {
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
      for (let i = 0; i < number(token); i++)
        fixed.push(...ref("科学（任一）"));
      continue;
    }
    if (/^[一两二三四]项社交技能/.test(token)) {
      group(token, number(token), ["魅惑", "话术", "恐吓", "说服"].map(named));
      continue;
    }
    if (token === "科学（化学和任意两项）") {
      fixed.push(
        ...ref("科学（化学）"),
        ...ref("科学（任一）"),
        ...ref("科学（任一）"),
      );
      continue;
    }
    if (token === "技艺（任二）") {
      fixed.push(...ref("技艺（任一）"), ...ref("技艺（任一）"));
      continue;
    }
    const multiple = token.match(/^科学（([^）]+)）$/);
    if (multiple && /[，、]/.test(multiple[1])) {
      for (const subject of split(multiple[1]))
        fixed.push(...ref("科学（" + subject + "）"));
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
  }
  if (special)
    group(
      special[2] + special[3],
      number(special[2]),
      split(special[3].replace(/[。]$/, "")).flatMap(ref),
    );
  const total = fixed.length + choices.reduce((n, c) => n + c.count, 0) + free;
  if (total !== 8)
    throw new Error(
      o.id +
        " has " +
        total +
        " skills: " +
        JSON.stringify({ fixed, choices, free }),
    );
  return {
    occupationId: o.id,
    version,
    fixed,
    choices,
    free,
    source: "COC.XLSX.职业及经历包.G" + (Number(o.id.slice(4)) + 2),
    ...(notes.length ? { note: notes.join(" ") } : {}),
  };
}
const result = occupations.map(build);
fs.writeFileSync(
  new URL("../apps/server/src/coc7/occupation-templates.json", import.meta.url),
  JSON.stringify(result, null, 2) + "\n",
);
console.log("Generated " + result.length + " eight-skill templates.");
