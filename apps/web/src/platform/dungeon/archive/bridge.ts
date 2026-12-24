import { archiveEdition } from "./availability";

export type Monster = {
  name: string;
  source: string;
  cr: string;
  hp: number;
  ac: number;
  speed: number;
  str: number;
  dex: number;
  con: number;
  int: number;
  wis: number;
  cha: number;
};

function boundedString(value: unknown, max: number, optional = false): value is string {
  return (
    typeof value === "string" &&
    value.length <= max &&
    (optional || !!value.trim()) &&
    !/[<>\p{Cc}\p{Cf}]/u.test(value)
  );
}

function integer(value: unknown, min: number, max: number): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= min && value <= max;
}

// Build a new object; never forward raw wiki entries, markup or other unreviewed fields.
function parseMonster(monster: unknown): Monster | null {
  if (!monster || typeof monster !== "object" || Array.isArray(monster)) return null;
  const m = monster as Record<string, unknown>;
  if (
    !boundedString(m.name, 64) ||
    !boundedString(m.source, 32, true) ||
    !boundedString(m.cr, 12, true) ||
    !/^(?:\d+|1\/[248])?$/.test(m.cr) ||
    !integer(m.hp, 1, 9999) ||
    !integer(m.ac, 1, 99) ||
    !integer(m.speed, 0, 999) ||
    !integer(m.str, 1, 30) ||
    !integer(m.dex, 1, 30) ||
    !integer(m.con, 1, 30) ||
    !integer(m.int, 1, 30) ||
    !integer(m.wis, 1, 30) ||
    !integer(m.cha, 1, 30)
  )
    return null;
  return {
    name: m.name.trim(),
    source: m.source.trim(),
    cr: m.cr.trim(),
    hp: m.hp,
    ac: m.ac,
    speed: m.speed,
    str: m.str,
    dex: m.dex,
    con: m.con,
    int: m.int,
    wis: m.wis,
    cha: m.cha,
  };
}

export function archiveChannel(
  origin: string,
  frame: Window,
  moduleId: string,
  edition: string,
  request: string,
  picking: boolean,
) {
  let ready = false;
  let consumed = false;
  return (event: Pick<MessageEvent, "origin" | "source" | "data">) => {
    if (
      consumed ||
      event.origin !== origin ||
      event.source !== frame ||
      !frame ||
      !request ||
      !archiveEdition(edition)
    )
      return;
    const data = event.data as Record<string, unknown> | null;
    if (data?.request !== request || data.edition !== edition) return;
    if (!ready && data.type === `${moduleId}.archive.ready`) {
      ready = true;
      return { type: "ready" } as const;
    }
    if (!ready || !picking || data.type !== `${moduleId}.archive.monster`) return;
    const monster = parseMonster(data.monster);
    if (
      !monster ||
      (monster.source === "MM" && edition !== "2014") ||
      (monster.source === "XMM" && edition !== "2024")
    )
      return { type: "invalid" } as const;
    consumed = true;
    return { type: "pick", monster } as const;
  };
}
