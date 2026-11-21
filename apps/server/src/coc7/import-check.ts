// Skill checks shown after an Excel import. They compare the imported card with the
// rules the platform enforces for newly created cards, but never block the import:
// the Keeper makes the final call, and the results are kept on the card for review.
import { cocCatalog, baseSkill, occupationBudget, type Profile, type Stats } from "./rules.js";
import { occupationTemplate, type OccupationRequirement } from "./occupation.js";

export type SkillCheck = {
  level: "error" | "notice";
  code: string;
  message: string;
  skillIds: string[];
};
export const skillCheck = (
  level: SkillCheck["level"],
  code: string,
  message: string,
  skillIds: string[] = [],
): SkillCheck => ({ level, code, message, skillIds });

type ImportedSkill = Profile["skills"][number];
const credit = "left-25",
  mythos = "left-26";
// Specialty slots: a template requirement on one slot matches any slot of its family.
const slotFamilies = [
  ["left-19", "left-20", "left-21"],
  ["right-30", "right-31", "right-32"],
  ["left-33", "left-34", "left-35"],
  ["left-36", "left-37", "left-38"],
  ["left-43", "left-44", "left-45"],
];
const family = (id: string) => slotFamilies.find((f) => f.includes(id));
const specialtyKey = (s: string) => s.replace(/[\s　()（）]/g, "").replace(/[语文]$/, "");
function fitsRequirement(r: OccupationRequirement, s: ImportedSkill) {
  const sameSlot = r.id === s.id || (!!family(r.id) && family(r.id) === family(s.id));
  if (!sameSlot) return false;
  const actual = specialtyKey(s.specialty ?? "");
  if (r.specialties?.length) return r.specialties.some((x) => specialtyKey(x) === actual);
  if (r.specialty && !r.flexible) return specialtyKey(r.specialty) === actual;
  return true;
}
export function skillLabel(s: Pick<ImportedSkill, "id" | "name" | "specialty">) {
  const name = (s.name ?? cocCatalog.skills.find((d) => d.id === s.id)?.name ?? s.id)
    .replace(/[①②③]/g, "")
    .replace(/[:：]$/, "");
  return s.specialty ? `${name}（${s.specialty}）` : name;
}
const list = (skills: ImportedSkill[], show = 6) =>
  skills.slice(0, show).map(skillLabel).join("、") +
  (skills.length > show ? ` 等 ${skills.length} 项` : "");

/** Can these occupation-point skills be matched to the occupation's fixed, grouped and free slots? */
function occupationFits(selected: ImportedSkill[], occupationId: string) {
  const t = occupationTemplate(occupationId);
  const fixedUsed = t.fixed.map(() => false),
    caps = t.choices.map((g) => g.count);
  const go = (i: number, free: number): boolean => {
    if (i === selected.length) return true;
    const s = selected[i];
    for (let j = 0; j < t.fixed.length; j++)
      if (!fixedUsed[j] && fitsRequirement(t.fixed[j], s)) {
        fixedUsed[j] = true;
        if (go(i + 1, free)) return true;
        fixedUsed[j] = false;
      }
    for (let j = 0; j < t.choices.length; j++)
      if (caps[j] > 0 && t.choices[j].options.some((r) => fitsRequirement(r, s))) {
        caps[j]--;
        if (go(i + 1, free)) return true;
        caps[j]++;
      }
    return free > 0 && go(i + 1, free - 1);
  };
  const unlisted = selected.filter(
    (s) =>
      !t.fixed.some((r) => fitsRequirement(r, s)) &&
      !t.choices.some((g) => g.options.some((r) => fitsRequirement(r, s))),
  );
  return { ok: go(0, t.free), unlisted, free: t.free };
}

/**
 * Check an imported card's skills.
 * `stats` is null while attributes are still missing; `occupationKnown` is false
 * while the sheet's occupation has not been matched or chosen.
 */
export function checkSkills(
  profile: Profile,
  stats: Stats | null,
  options: { mode: "table" | "st"; occupationKnown: boolean },
): SkillCheck[] {
  const out: SkillCheck[] = [];
  const skills = profile.skills;
  const occupation = cocCatalog.occupations.find((o) => o.id === profile.occupationId)!;
  const total = (s: ImportedSkill) =>
    (s.base ?? (stats ? baseSkill(s.id, stats, s.specialty) : 0)) +
    s.occupation +
    s.personal +
    s.growth;
  const spent = (key: "occupation" | "personal") => skills.reduce((n, s) => n + s[key], 0);

  const mythosSkill = skills.find((s) => s.id === mythos);
  if (mythosSkill && (mythosSkill.occupation || mythosSkill.personal))
    out.push(
      skillCheck(
        "error",
        "mythos_points",
        `克苏鲁神话分配了 ${mythosSkill.occupation + mythosSkill.personal} 点职业／兴趣点；初始克苏鲁神话不能用技能点购买。`,
        [mythos],
      ),
    );
  const over = skills.filter((s) => s.id !== credit && s.id !== mythos && total(s) - s.growth > 99);
  if (stats && over.length)
    out.push(
      skillCheck(
        "error",
        "creation_cap",
        `建卡分配后超过 99：${list(over)}。`,
        over.map((s) => s.id),
      ),
    );

  const creditSkill = skills.find((s) => s.id === credit);
  if (creditSkill?.personal)
    out.push(
      skillCheck(
        "notice",
        "credit_personal",
        `信用评级用了 ${creditSkill.personal} 点兴趣点；平台新建卡只允许用职业点提升信用评级，请守密人确认。`,
        [credit],
      ),
    );

  const custom = skills.filter((s) => !cocCatalog.skills.some((d) => d.id === s.id));
  if (custom.length)
    out.push(
      skillCheck(
        "notice",
        "custom",
        `以下技能不在平台技能表中，已作为自定义技能导入：${list(custom, 8)}。`,
        custom.map((s) => s.id),
      ),
    );
  // A sheet whose skill table is still untouched has nothing to check against budgets yet.
  if (options.mode === "table" && !skills.some((s) => s.occupation || s.personal || s.growth)) {
    const budget =
      stats && options.occupationKnown
        ? `（可用职业点 ${occupationBudget(occupation.id, stats)}、兴趣点 ${stats.INT * 2}）`
        : "";
    out.push(skillCheck("notice", "unallocated", `技能表还没有分配职业点或兴趣点${budget}。`));
    return out;
  }
  if (options.mode === "st")
    out.push(
      skillCheck(
        "notice",
        "points_unknown",
        "表格没有技能分配表，只有 .st 指令中的最终成功率，无法区分职业点与兴趣点，未核对点数额度与本职技能。",
      ),
    );

  if (!options.occupationKnown)
    out.push(
      skillCheck(
        "notice",
        "occupation_pending",
        "选择职业后才能核对职业点额度、信用评级范围与本职技能。",
      ),
    );
  else {
    const [min, max] = occupation.credit.split("-").map(Number);
    const creditValue = creditSkill ? total(creditSkill) : 0;
    if (creditValue < min || creditValue > max)
      out.push(
        skillCheck(
          "error",
          "credit_range",
          `信用评级为 ${creditValue}，不在「${occupation.name}」的 ${min}–${max} 范围内。`,
          [credit],
        ),
      );
    if (options.mode === "table") {
      const selected = skills.filter((s) => s.occupation > 0 && s.id !== credit && s.id !== mythos);
      if (selected.length > 8)
        out.push(
          skillCheck(
            "error",
            "occupation_count",
            `有 ${selected.length} 项技能使用了职业点，本职技能最多 8 项（信用评级另计）。`,
            selected.map((s) => s.id),
          ),
        );
      const fit = occupationFits(selected, occupation.id);
      if (!fit.ok) {
        const named = fit.unlisted.length > fit.free ? fit.unlisted : selected;
        out.push(
          skillCheck(
            "error",
            "occupation_skills",
            (fit.unlisted.length > fit.free
              ? `以下技能用了职业点，但不在「${occupation.name}」的本职技能中${fit.free ? `（另可任选 ${fit.free} 项）` : ""}：${list(fit.unlisted)}。`
              : `本职技能超出「${occupation.name}」的分组选项或任选名额：${list(selected, 8)}。`) +
              `职业技能：${occupation.skills}`,
            named.map((s) => s.id),
          ),
        );
      }
    }
  }

  if (!stats)
    out.push(
      skillCheck(
        "notice",
        "stats_pending",
        "补填全部属性后才能核对职业点、兴趣点额度与技能初始值。",
      ),
    );
  else if (options.mode === "table") {
    const budgets: [string, string, number, number, string][] = [];
    if (options.occupationKnown)
      budgets.push([
        "occupation",
        "职业点",
        spent("occupation"),
        occupationBudget(occupation.id, stats),
        `「${occupation.name}」${occupation.formula}`,
      ]);
    budgets.push(["personal", "兴趣点", spent("personal"), stats.INT * 2, "智力×2"]);
    for (const [key, name, used, max, formula] of budgets)
      if (used > max)
        out.push(
          skillCheck(
            "error",
            `${key}_over`,
            `${name}用了 ${used}，可用 ${max}（${formula}），超出 ${used - max} 点。`,
          ),
        );
      else if (used < max)
        out.push(
          skillCheck(
            "notice",
            `${key}_unspent`,
            `${name}还有 ${max - used} 点未分配（已用 ${used}／${max}，${formula}）。`,
          ),
        );

    const wrongBase = skills.filter((s) => {
      if (s.base === undefined || !cocCatalog.skills.some((d) => d.id === s.id)) return false;
      return s.base !== baseSkill(s.id, stats, s.specialty);
    });
    if (wrongBase.length)
      out.push(
        skillCheck(
          "notice",
          "base_differs",
          `初始值与规则计算不同，已按表格导入：${wrongBase
            .slice(0, 6)
            .map(
              (s) => `${skillLabel(s)} 表格 ${s.base}／规则 ${baseSkill(s.id, stats, s.specialty)}`,
            )
            .join("、")}${wrongBase.length > 6 ? ` 等 ${wrongBase.length} 项` : ""}。`,
          wrongBase.map((s) => s.id),
        ),
      );
    const grown = skills.filter((s) => s.growth > 0);
    if (grown.length)
      out.push(
        skillCheck(
          "notice",
          "growth",
          `含成长值（已有经历的调查员）：${grown
            .slice(0, 6)
            .map((s) => `${skillLabel(s)} +${s.growth}`)
            .join("、")}${grown.length > 6 ? ` 等 ${grown.length} 项` : ""}。`,
          grown.map((s) => s.id),
        ),
      );
  }
  return out.sort((a, b) => (a.level === b.level ? 0 : a.level === "error" ? -1 : 1));
}
