import { parseDamage } from "./dice.js";

export type WeaponSource = {
  name: string;
  skill: string;
  success?: number | null;
  damage: string;
  ammo: string;
  attacks?: string;
  range?: string;
  customized?: boolean;
};

// A catalog slot can be renamed without changing its skill. Only NPCs and custom slots
// need the free-text fallback, e.g. an NPC with the generic skill “射击”.
const catalogKinds = new Map([
  ["手枪", "firearm"],
  ["步枪/霰弹枪", "firearm"],
  ["冲锋枪", "firearm"],
  ["机关枪", "machineGun"],
  ["弓术", "projectile"],
  ["投掷", "projectile"],
]);
function weaponKind(w: WeaponSource) {
  if (w.customized === false) return catalogKinds.get(w.skill) ?? "melee";
  const label = `${w.skill} ${w.name}`;
  if (/机(?:关)?枪|machine[ -]?gun|minigun|gatling/i.test(label)) return "machineGun";
  if (/弓|弩|投掷|throw|\b(?:cross|long|short)?bow\b/i.test(label)) return "projectile";
  if (
    /手枪|步枪|霰弹|冲锋枪|火器|火枪|firearm|handgun|pistol|revolver|rifle|shotgun|\bsmg\b/i.test(
      label,
    )
  )
    return "firearm";
  return "melee";
}

// Splitting is permitted only for shotgun damage. Never turn a blast radius into a
// damage band, accept an integer alone, or discard a suffix such as “+燃烧”.
function damageSegments(w: WeaponSource, db: string, firearm: boolean) {
  if (
    firearm &&
    w.damage.includes("/") &&
    /霰弹|shotgun/i.test(w.customized === false ? w.skill : `${w.skill} ${w.name}`)
  ) {
    const parts = w.damage.split("/");
    if (
      parts.length < 2 ||
      parts.length > 3 ||
      !parts.every((p) => /^\d{0,2}D\d{1,3}(?:[+-]\d{1,4})?$/i.test(p))
    )
      throw new Error("霰弹伤害须为两档或三档完整骰式。");
    for (const part of parts) parseDamage(part, db);
    return parts;
  }
  parseDamage(w.damage, db);
}

/** Previewing a magazine list does not select one. Deployment must confirm rounds separately. */
export function weaponRules(w: WeaponSource, db: string, capacity?: number) {
  const kind = weaponKind(w);
  const firearm = kind === "firearm" || kind === "machineGun";
  const reasons: string[] = [];
  if (!Number.isFinite(w.success)) reasons.push("缺少技能成功率");
  let segments: string[] | undefined;
  let projectile = false;
  try {
    segments = damageSegments(w, db, firearm);
    if (kind === "projectile") {
      projectile = true;
      reasons.push("弓弩、投掷仅提示原始伤害公式，不能按近战结算");
    }
  } catch (e) {
    reasons.push(`伤害「${w.damage || "未填写"}」无法自动结算：${(e as Error).message}`);
  }
  let selected = 0;
  let capacities: number[] | undefined;
  let volleyOnly = false;
  if (firearm) {
    if (!/^[1-9]\d{0,3}(?:\/[1-9]\d{0,3})*$/.test(w.ammo)) {
      reasons.push(`弹容量「${w.ammo}」须为 1～9999 的正整数或斜线分隔的规格`);
    } else {
      const sizes = w.ammo.split("/").map(Number);
      if (sizes.length > 1) capacities = sizes;
      if (capacity !== undefined && !sizes.includes(capacity))
        reasons.push(`所选弹容量不在「${w.ammo}」中`);
      else selected = capacity ?? (sizes.length === 1 ? sizes[0] : 0);
    }

    // An unknown machine gun or damaged catalog text is not evidence of a firing mode.
    const rate = w.attacks?.normalize("NFKC").replace(/\s/g, "") ?? "";
    volleyOnly =
      /^(?:全自动|连射|连发|点射|短点射|(?:full-?)?auto(?:matic)?|burst)(?:only)?$/i.test(rate);
    if (
      !volleyOnly &&
      (kind === "machineGun" || /自动|连射|连发|点射|auto|burst/i.test(rate)) &&
      !/^(?:1(?:\(\d+\))?(?:or|或|\/|$)|单发|半自动|single|semi-?auto)/i.test(rate)
    )
      reasons.push(`射击方式「${w.attacks || "未填写"}」无法确认可单发或连发`);
  }
  return {
    firearm,
    capacity: selected,
    ...(capacities && { capacities }),
    ...(segments && { segments }),
    ...(firearm && w.attacks && { rate: w.attacks }),
    ...((firearm || projectile) && w.range && { ranges: w.range }),
    ...(volleyOnly && { volleyOnly }),
    ...(projectile && { projectile }),
    manualOnly: reasons.length > 0,
    ...(reasons.length && { manualReason: reasons.join("；") }),
  };
}
