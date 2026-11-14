import templates from "./occupation-templates.json" with { type: "json" };
import { ApiError } from "../domain.js";
import type { Profile } from "./rules.js";

export const occupationTemplateVersion = "coc7-occupations-v1";
export type OccupationRequirement = {
  id: string;
  label: string;
  specialty?: string;
  specialties?: string[];
  flexible?: boolean;
};
export type OccupationTemplate = {
  occupationId: string;
  version: string;
  fixed: OccupationRequirement[];
  choices: {
    key: string;
    label: string;
    count: number;
    options: OccupationRequirement[];
  }[];
  free: number;
  source: string;
  note?: string;
};
export const occupationTemplates = templates as OccupationTemplate[];
export const occupationTemplate = (id: string) =>
  occupationTemplates.find((t) => t.occupationId === id)!;
const match = (r: OccupationRequirement, p: Profile) => {
  const specialty = p.skills.find((s) => s.id === r.id)?.specialty ?? "";
  return !r.specialty || specialty === r.specialty;
};

// For new cards, fixed slots are filled by the service even if a client omits
// them. Other selections remain subject to the template's choice budget.
export function applyOccupationDefaults(profile: Profile): Profile {
  const template = occupationTemplate(profile.occupationId),
    skills = [...profile.skills];
  for (const requirement of template.fixed) {
    const i = skills.findIndex((s) => s.id === requirement.id);
    const old =
      i < 0
        ? {
            id: requirement.id,
            specialty: "",
            occupation: 0,
            personal: 0,
            growth: 0,
          }
        : skills[i];
    const next = {
      ...old,
      ...(requirement.specialty ? { specialty: requirement.specialty } : {}),
    };
    if (i < 0) skills.push(next);
    else skills[i] = next;
  }
  return {
    ...profile,
    occupationTemplateVersion,
    skills,
    occupationSkills: [
      ...new Set([
        ...template.fixed.map((r) => r.id),
        ...profile.occupationSkills,
      ]),
    ],
  };
}
export function validateOccupation(profile: Profile) {
  const template = occupationTemplate(profile.occupationId);
  for (const fixed of template.fixed)
    if (!profile.occupationSkills.includes(fixed.id) || !match(fixed, profile))
      throw new ApiError(
        400,
        "COC_OCCUPATION_FIXED",
        "该职业的固定技能与专长不能取消或替换。",
      );
  const selected = profile.occupationSkills.filter(
    (id) => !template.fixed.some((r) => r.id === id),
  );
  if (selected.some((id) => ["left-25", "left-26"].includes(id)))
    throw new ApiError(
      400,
      "COC_OCCUPATION_EXTRA",
      "信用评级单独分配职业点，克苏鲁神话需守密人裁定。",
    );
  const caps = template.choices.map((g) => g.count);
  function assign(index: number, free: number): boolean {
    if (index === selected.length) return true;
    const id = selected[index];
    for (let j = 0; j < template.choices.length; j++)
      if (
        caps[j] > 0 &&
        template.choices[j].options.some(
          (r) => r.id === id && match(r, profile),
        )
      ) {
        caps[j]--;
        if (assign(index + 1, free)) return true;
        caps[j]++;
      }
    return free > 0 && assign(index + 1, free - 1);
  }
  if (!assign(0, template.free))
    throw new ApiError(
      400,
      "COC_OCCUPATION_EXTRA",
      "本职技能超出职业的分组选项或额外任选名额。",
    );
  const all = profile.occupationSkills.map((id) => ({
    id,
    specialty: profile.skills.find((s) => s.id === id)?.specialty ?? "",
  }));
  for (const family of [
    ["left-19", "left-20", "left-21"],
    ["right-30", "right-31", "right-32"],
    ["left-43", "left-44", "left-45"],
    ["left-33", "left-34", "left-35"],
    ["left-36", "left-37", "left-38"],
  ]) {
    const values = all
      .filter((s) => family.includes(s.id) && s.specialty)
      .map((s) => s.specialty.trim());
    if (new Set(values).size !== values.length)
      throw new ApiError(
        400,
        "COC_OCCUPATION_SPECIALTY",
        "同一类本职技能的多个专长必须不同。",
      );
  }
  for (const r of [
    ...template.fixed,
    ...template.choices.flatMap((g) => g.options),
  ] as OccupationRequirement[]) {
    if (r.specialties && profile.occupationSkills.includes(r.id)) {
      const actual = profile.skills.find((s) => s.id === r.id)?.specialty ?? "";
      if (actual && !r.specialties.includes(actual))
        throw new ApiError(
          400,
          "COC_OCCUPATION_SPECIALTY",
          "请选择职业允许的专长：" + r.specialties.join("、"),
        );
    }
  }
}
