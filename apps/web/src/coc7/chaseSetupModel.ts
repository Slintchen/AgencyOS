import type { ChaseAction, ChaseInput, ChaseNode, ChaseOption } from "./chase";

type UnitNumber = "mov" | "dex" | "position" | "speed" | "actions";
export type UnitDraft = Omit<ChaseInput, UnitNumber> & Record<UnitNumber, string>;

export function blankUnit(side: ChaseInput["side"]): UnitDraft {
  return {
    id: crypto.randomUUID(),
    side,
    kind: "foot",
    driver: "",
    passengers: [],
    label: "",
    skill: "con",
    mov: "8",
    dex: "50",
    position: "0",
    speed: "",
    actions: "",
  };
}

export function changeKind(
  unit: UnitDraft,
  kind: ChaseInput["kind"],
  driver?: ChaseOption,
): UnitDraft {
  return {
    ...unit,
    kind,
    skill: kind === "vehicle" ? "drive" : kind === "mount" ? "ride" : "con",
    passengers: kind === "foot" ? [] : unit.passengers,
    mov: kind === "foot" ? String(driver?.mov ?? 8) : unit.mov,
  };
}

function integer(value: string, min: number, max: number) {
  const n = Number(value);
  if (!value.trim() || !Number.isInteger(n) || n < min || n > max)
    throw new Error(`请填写 ${min} 至 ${max} 的整数。`);
  return n;
}

export function prepareUnits(
  drafts: UnitDraft[],
  options: ChaseOption[],
  finish: number,
): ChaseInput[] {
  const available = new Map(options.map((o) => [o.key, o]));
  return drafts.map(({ mov, dex, position, speed, actions, ...unit }) => {
    const driver = available.get(unit.driver);
    for (const key of [unit.driver, ...unit.passengers]) {
      if (!available.delete(key)) throw new Error("有角色重复或已离桌，请重新选择。");
    }
    const label = unit.label.trim() || driver?.name.trim();
    if (!label || label.length > 60) throw new Error("请填写不超过 60 字的公开名称。");
    if (unit.passengers.length > 12 || (unit.kind === "foot" && unit.passengers.length))
      throw new Error("徒步者不能搭载乘客，其他单元最多搭载 12 人。");
    return {
      ...unit,
      label,
      mov: integer(mov, 1, 99),
      dex: integer(dex, 0, 999),
      position: integer(position, 0, finish),
      ...(speed && { speed: integer(speed, 1, 100) }),
      ...(actions && { actions: integer(actions, 0, 100) }),
    };
  });
}

export function readRoute(data: FormData, furthest = 0) {
  const finish = integer(String(data.get("finish")), 1, 50);
  if (finish < furthest) throw new Error(`终点不能早于最前方的单元（第 ${furthest} 格）。`);
  const labels = data.getAll("nodeLabel"),
    kinds = data.getAll("nodeKind");
  const nodes: ChaseNode[] = data.getAll("at").map((value, i) => {
    const label = String(labels[i] ?? "").trim(),
      at = integer(String(value), 1, finish);
    if (!label) throw new Error(`请填写第 ${at} 格的节点名称。`);
    return { at, kind: kinds[i] === "hazard" ? "hazard" : "barrier", label };
  });
  if (new Set(nodes.map((n) => n.at)).size !== nodes.length)
    throw new Error("每格只能设置一个障碍或险情。");
  return { finish, nodes: nodes.sort((a, b) => a.at - b.at) };
}

export function adjustment(unitId: string, data: FormData, finish: number) {
  const body: Extract<ChaseAction, { action: "adjust" }> = { action: "adjust", unitId };
  const max = { position: finish, speed: 100, actions: 100, dex: 999 };
  const keys = ["position", "speed", "actions", "dex"] as const;
  for (const key of keys) {
    const value = data.get(key);
    if (value) body[key] = integer(String(value), key === "speed" ? 1 : 0, max[key]);
  }
  if (!keys.some((key) => key in body)) throw new Error("至少填写一项调整。留空的项目不覆盖。");
  return body;
}

export function reviewEffect(actor: ChaseOption, data: FormData) {
  const damage = integer(String(data.get("damage") || 0), 0, 999);
  const body: Extract<ChaseAction, { action: "effect" }> = {
    action: "effect",
    actor: actor.key,
    actorVersion: actor.version,
    damage,
  };
  const changes: string[] = [];
  if (damage) {
    if (!actor.hp) throw new Error("角色 HP 未知或已归零，不能扣血。");
    changes.push(`HP ${actor.hp} → ${Math.max(0, actor.hp - damage)}`);
  }
  const slot = data.get("slot");
  if (slot) {
    const weapon = actor.weapons.find((w) => String(w.slot) === slot);
    if (!weapon || weapon.slot > 99 || weapon.jammed || !weapon.rounds)
      throw new Error("此武器当前不能扣弹。");
    body.slot = weapon.slot;
    body.shots = integer(String(data.get("shots")), 1, Math.min(999, weapon.rounds));
    changes.push(
      `${weapon.name}（槽 ${weapon.slot + 1}）余弹 ${weapon.rounds} → ${weapon.rounds - body.shots}`,
    );
  }
  if (!changes.length) throw new Error("请填写伤害或选择武器扣弹。");
  return { body, summary: `${actor.name} · ${changes.join(" · ")}` };
}
