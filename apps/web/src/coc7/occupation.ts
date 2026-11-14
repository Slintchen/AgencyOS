import type { Profile, OccupationTemplate } from "./types";
export const occupationVersion = "coc7-occupations-v1";
export function applyTemplate(
  profile: Profile,
  template: OccupationTemplate,
  reset = false,
): Profile {
  const skills = profile.skills.map((s) =>
    reset ? { ...s, occupation: 0 } : s,
  );
  for (const r of template.fixed) {
    const i = skills.findIndex((s) => s.id === r.id),
      old =
        i < 0
          ? { id: r.id, specialty: "", occupation: 0, personal: 0, growth: 0 }
          : skills[i];
    const next = {
      ...old,
      ...(r.specialty
        ? { specialty: r.specialty }
        : r.specialties
          ? {
              specialty: r.specialties.includes(old.specialty)
                ? old.specialty
                : r.specialties[0],
            }
          : {}),
    };
    if (i < 0) skills.push(next);
    else skills[i] = next;
  }
  return {
    ...profile,
    occupationTemplateVersion: occupationVersion,
    occupationSkills: reset
      ? template.fixed.map((r) => r.id)
      : [
          ...new Set([
            ...template.fixed.map((r) => r.id),
            ...profile.occupationSkills,
          ]),
        ],
    skills,
  };
}
export function selectionFits(ids: string[], template: OccupationTemplate) {
  const extras = ids.filter((id) => !template.fixed.some((r) => r.id === id)),
    caps = template.choices.map((g) => g.count);
  function assign(i: number, free: number): boolean {
    if (i === extras.length) return true;
    for (let j = 0; j < template.choices.length; j++)
      if (
        caps[j] > 0 &&
        template.choices[j].options.some((o) => o.id === extras[i])
      ) {
        caps[j]--;
        if (assign(i + 1, free)) return true;
        caps[j]++;
      }
    return free > 0 && assign(i + 1, free - 1);
  }
  return ids.length <= 8 && assign(0, template.free);
}
export function toggleOccupation(
  profile: Profile,
  id: string,
  checked: boolean,
  template: OccupationTemplate,
): Profile {
  const ids = profile.occupationSkills.filter((k) => k !== id);
  if (checked) ids.push(id);
  if (!selectionFits(ids, template)) return profile;
  const requirement = template.choices
    .flatMap((g) => g.options)
    .find((o) => o.id === id && o.specialty);
  let skills = profile.skills;
  if (checked && requirement?.specialty) {
    const i = skills.findIndex((s) => s.id === id),
      old =
        i < 0
          ? { id, specialty: "", occupation: 0, personal: 0, growth: 0 }
          : skills[i],
      next = { ...old, specialty: requirement.specialty };
    skills =
      i < 0 ? [...skills, next] : skills.map((s, j) => (j === i ? next : s));
  }
  if (!checked)
    skills = skills.map((s) => (s.id === id ? { ...s, occupation: 0 } : s));
  return { ...profile, occupationSkills: ids, skills };
}
