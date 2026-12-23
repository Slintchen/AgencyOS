import { randomInt, randomUUID } from "node:crypto";
import {
  layers,
  cardOf,
  controller,
  stats,
  mayMove,
  cell,
  index,
  inside,
  same,
  permitted,
  requireManagePolicy,
  requireRule as check,
  type Scene,
  type Token,
  type Point,
  type Action,
  type Game,
  type Context,
} from "./tactical-model.js";
import { distances, explore, sight } from "./tactical-view.js";
import {
  pawnLook,
  recipePrefix,
} from "../../../../packages/character-pack-format/character-pack-format.js";

/** Portable setups cannot carry personal uploads or reference external sprite packs. */
export function isBuiltInSprite(value: string): boolean {
  return (
    /^(?:lpc1|mini1):[a-z0-9_:]{1,150}$/.test(value) ||
    ["elf.png", "skeleton.png"].includes(value) ||
    !!pawnLook(value)
  );
}
function sprite(value: string) {
  if (isBuiltInSprite(value)) return value;
  check(!value.startsWith(recipePrefix), "角色配方无效，地图棋子只能使用平台内置的 AgencyOS-64px");
  check(/^data:image\/png;base64,[a-zA-Z0-9+/]+=*$/.test(value), "请选择标准 PNG 精灵图");
  const bytes = Buffer.from(value.slice(22), "base64");
  check(
    bytes.length >= 33 &&
      bytes.readUInt32BE(0) === 0x89504e47 &&
      bytes.readUInt32BE(4) === 0x0d0a1a0a &&
      [96, 192].includes(bytes.readUInt32BE(16)) &&
      bytes.readUInt32BE(20) * 3 === bytes.readUInt32BE(16) * 5,
    "请上传 96×160 或 192×320 的图集",
  );
  return value;
}
function room(g: Game, id: string) {
  const m = g.scenes.find((m) => m.id === id);
  check(m, "场景不存在");
  return m;
}
function actor(g: Game, id: string) {
  const t = g.tokens.find((t) => t.id === id);
  check(t, "棋子尚未部署");
  return t;
}
function open(g: Game, m: Scene, p: Point, skip: Token[] = []) {
  return (
    inside(m, p) &&
    (g.settings.free ||
      (!m.blocked[index(m, p)] &&
        !g.tokens.some((t) => !skip.includes(t) && !t.hidden && t.scene === m.id && same(t, p))))
  );
}
// Every change of place is a jump unless the move action records a walk afterwards.
function assign(t: Token, m: Scene, p: Point) {
  t.scene = m.id;
  t.x = p.x;
  t.y = p.y;
  delete t.from;
  delete t.walkViewers;
  delete t.moveSpeed;
}

/** Backups must have readable map layers even when their event references are unfinished. */
export function validateSceneLayers(m: Scene, requireLayer: (ok: boolean, reason: string) => void) {
  const count = m.width * m.height;
  for (const value of Object.values(m.pictures ?? {})) {
    const header = Buffer.from(value.slice(22, 54), "base64");
    requireLayer(
      header.length >= 24 &&
        header.readUInt32BE(0) === 0x89504e47 &&
        header.readUInt32BE(4) === 0x0d0a1a0a &&
        header.readUInt32BE(16) > 0 &&
        header.readUInt32BE(16) <= 96 &&
        header.readUInt32BE(20) === header.readUInt32BE(16),
      "底图或图集切片无效",
    );
  }
  requireLayer(!m.underlay || m.underlay.length === count, "底图尺寸不正确");
  for (const k of layers) requireLayer(m[k].length === count, "地图图层尺寸不正确");
  requireLayer(
    m.blocked.every((i) => i <= 1) &&
      (!m.opaque || (m.opaque.length === count && m.opaque.every((i) => i <= 1))) &&
      m.secrets?.some((i) => i >= count) !== true,
    "遮挡层尺寸或秘密格错误",
  );
}

function load(g: Game, scenes: Scene[]) {
  check(new Set(scenes.map((m) => m.id)).size === scenes.length, "场景标识重复");
  g.scenes = scenes;
  g.tokens = [];
  g.memory = [];
  g.marks = [];
  g.round = 0;
  delete g.turnId;
  for (const m of scenes) {
    validateSceneLayers(m, check);
    m.opaque ??= m.objects.map((id) => {
      const tile = id % 100_000_000;
      return Number(
        [11, 12, 13, 14, 17, 39, 40].includes(tile) || [6, 8, 9, 10].includes(tile - 10014 * 4096),
      );
    });
    for (const p of [
      ...(m.spawns ?? []),
      ...(m.lights ?? []),
      ...(m.portals ?? []),
      ...(m.pawns ?? []),
    ])
      check(inside(m, p), "地图元素越界");
    for (const p of m.portals ?? []) check(inside(room(g, p.target), p.to), "传送落点越界");
    for (const p of m.pawns ?? []) {
      if (p.sprite) sprite(p.sprite);
      g.tokens.push({
        ...p,
        id: randomUUID(),
        manual: true,
        scene: m.id,
        facing: 0,
        faction: "NPC",
        locked: false,
        remaining: 0,
      });
    }
    delete m.pawns;
  }
}
function mapEdit(g: Game, a: Extract<Action, { op: "cell" }>, c: Context) {
  const m = room(g, a.scene);
  check(inside(m, a), "请在地图内选择");
  const i = index(m, a);
  const { x, y } = a;
  switch (a.kind) {
    case "wall":
    case "passage":
      (m.opaque ??= m.blocked.slice())[i] = Number(a.kind === "wall");
      break;
    case "prop":
      m.props[i] = a.tile ?? 0;
      break;
    case "light":
    case "removeLight":
      m.lights = (m.lights ?? []).filter((p) => !same(p, a));
      if (a.kind === "light") {
        check(m.lights.length < 64, "每个场景最多 64 盏灯");
        m.lights.push({ x, y, range: a.range ?? 5, angle: 360, facing: 0, on: true });
      }
      break;
    case "spawn":
    case "removeSpawn":
      m.spawns = (m.spawns ?? []).filter((p) => !same(p, a));
      if (a.kind === "spawn") {
        check(m.spawns.length < 128, "每个场景最多 128 个集结点");
        m.spawns.push({ x, y, group: a.group ?? "入口" });
      }
      break;
    default: {
      m.secrets = (m.secrets ?? []).filter((n) => n !== i);
      if (a.kind !== "reveal") m.secrets.push(i);
      const old = m.privateItems?.find((p) => p.i === i);
      m.privateItems = (m.privateItems ?? []).filter((p) => p.i !== i);
      if (a.kind === "private") {
        check(a.user && c.players.includes(a.user), "请选择本桌玩家");
        m.privateItems.push({ i, users: [...new Set([...(old?.users ?? []), a.user])] });
      }
      if (a.kind === "hide" || a.kind === "private")
        for (const memo of g.memory)
          if (memo.scene === m.id && memo.seen[i]) {
            memo.seen[i][2] = 0;
            memo.seen[i][3] = 0;
          }
      if (a.kind !== "hide" && m.effect && m.effect !== "none") {
        m.effectId = randomUUID();
        delete m.effectViewers;
        m.effectCell = i;
      }
    }
  }
}
export function apply(g: Game, a: Action, c: Context) {
  const { host, active, policy, user } = c,
    s = g.settings;
  permitted(!c.ended);
  if (!host)
    permitted(
      ["design", "move", "face", "switch", "emotion", "mark", "unmark", "portal"].includes(a.op),
    );
  if (!host && a.op === "mark")
    permitted(g.tokens.some((t) => !t.hidden && controller(t, c) === user && t.scene === a.scene));
  if (!host && "id" in a && a.op !== "design" && a.op !== "unmark")
    permitted(g.tokens.some((t) => t.id === a.id && !t.hidden && controller(t, c) === user));
  if (a.op !== "design" && a.op !== "settings") check(s.enabled, "请先开启本桌战棋");
  if (!host && a.op !== "design") permitted(active);
  if (a.op === "manage") requireManagePolicy(a, policy, s.turn);
  explore(g, c);
  switch (a.op) {
    case "settings": {
      const v = a.settings;
      if (active)
        check(
          Object.keys(s).every(
            (k) =>
              ["turn", "sceneChat"].includes(k) ||
              v[k as keyof typeof v] === s[k as keyof typeof s],
          ),
          "开团后只能切换回合模式和场景频道",
        );
      v.sceneChat ??= s.sceneChat ?? false;
      check(!v.sceneChat || c.sceneChat, "本模块的聊天不支持场景频道");
      check(
        v.turn === "free" || (policy.turns ?? ["shared"]).includes(v.turn),
        "模块未声明此回合模式",
      );
      check(
        policy.downVision === "host" || v.downVision === (policy.downVision ?? "none"),
        "倒地视野由模块指定",
      );
      check(
        policy.downMove === "host" || v.downMove === (policy.downMove === "allow"),
        "倒地移动由模块指定",
      );
      if (s.turn !== v.turn) {
        g.round = 0;
        delete g.turnId;
        for (const t of g.tokens) {
          t.remaining = 0;
          delete t.exhausted;
        }
      }
      g.settings = v;
      break;
    }
    case "publish":
      check(!active, "开团后不能覆盖全桌地图");
      load(g, a.scenes);
      break;
    case "design": {
      const card = c.cards.find((k) => k.id === a.id);
      permitted(card && (host || card.owner === user));
      let d = g.designs.find((d) => d.id === a.id);
      if (!d) {
        d = { id: a.id };
        g.designs.push(d);
      }
      if (a.sprite !== undefined) d.sprite = a.sprite ? sprite(a.sprite) : undefined;
      if (a.lamp !== undefined) {
        d.lamp = a.lamp ?? undefined;
        d.fromInventory = !!a.lamp && !!card.equipment?.includes(a.lamp.name);
        d.on = false;
        d.approved = false;
      }
      break;
    }
    case "approve": {
      const d = g.designs.find((d) => d.id === a.id);
      const name = d?.lamp?.name;
      check(d && name, "尚未申请光源");
      check(
        !a.allow ||
          !d.fromInventory ||
          c.cards.find((k) => k.id === a.id)?.equipment?.includes(name),
        "背包里已没有这件物品，请重新送审",
      );
      d.approved = a.allow;
      d.on = false;
      break;
    }
    case "deploy": {
      const card = c.cards.find((k) => k.id === a.id),
        m = room(g, a.scene),
        t = g.tokens.find((t) => t.id === a.id);
      check(card || t, "角色卡不存在");
      check(open(g, m, a, t ? [t] : []), "落点受阻或已有棋子");
      if (t) assign(t, m, a);
      else if (card)
        g.tokens.push({
          id: card.id,
          scene: m.id,
          x: a.x,
          y: a.y,
          portrait: card.owner ? 0 : 2,
          name: card.name,
          facing: 0,
          faction: card.owner ? "队伍" : "NPC",
          remaining: 0,
          hidden: false,
          locked: false,
        });
      break;
    }
    case "manage": {
      const t = actor(g, a.id);
      if (a.remove) {
        g.tokens = g.tokens.filter((q) => q !== t);
        if (t.id === g.turnId) g.turnId = g.tokens[0]?.id;
        break;
      }
      if (a.controller !== undefined) {
        check(!cardOf(t, c)?.owner, "玩家角色卡归属不能转移");
        check(a.controller === null || c.players.includes(a.controller), "控制者必须是本桌玩家");
        t.controller = a.controller ?? undefined;
      }
      if (a.hidden !== undefined) t.hidden = a.hidden;
      if (a.locked !== undefined) t.locked = a.locked;
      if (a.override !== undefined) t.override = a.override ?? undefined;
      if (a.exhaust) {
        t.remaining = 0;
        t.exhausted = true;
      }
      if (a.faction) t.faction = a.faction;
      break;
    }
    case "order": {
      check(
        a.ids.length === g.tokens.length && new Set(a.ids).size === a.ids.length,
        "请提交完整且不重复的棋子顺序",
      );
      g.tokens = a.ids.map((id) => actor(g, id));
      break;
    }
    case "round": {
      check(active && s.turn !== "free" && g.tokens.length, "请开团、部署棋子并选择回合模式");
      const next = g.tokens.findIndex((t) => t.id === g.turnId) + 1;
      if (s.turn === "ordered" && next > 0 && next < g.tokens.length) {
        g.turnId = g.tokens[next].id;
        break;
      }
      g.round++;
      g.turnId = s.turn === "ordered" ? g.tokens[0].id : undefined;
      for (const t of g.tokens) {
        t.remaining = stats(t, g, c).move;
        delete t.exhausted;
      }
      break;
    }
    case "transfer": {
      const m = room(g, a.scene),
        list = a.ids.map((id) => actor(g, id));
      check(new Set(list).size === list.length, "不可重复传送");
      const points = (m.spawns ?? []).filter((p) => p.group === a.group && open(g, m, p, list));
      const slots = [...new Map(points.map((p) => [index(m, p), p])).values()];
      check(slots.length >= list.length, "可用集结点不足，全员保持原位");
      for (const t of list) assign(t, m, slots.splice(randomInt(slots.length), 1)[0]);
      break;
    }
    case "cell":
      mapEdit(g, a, c);
      break;
    case "weather": {
      const m = room(g, a.scene);
      m.weather = a.weather;
      m.effect = a.effect;
      delete m.effectId;
      delete m.effectViewers;
      delete m.effectCell;
      if (a.effect !== "none" && a.durationMs !== undefined) m.effectDurationMs = a.durationMs;
      else delete m.effectDurationMs;
      break;
    }
    case "mark": {
      const m = room(g, a.scene);
      const visible = host || !s.fog ? null : sight(m, user, g, c);
      permitted(
        host || g.tokens.some((t) => t.scene === m.id && !t.hidden && controller(t, c) === user),
      );
      for (const p of a.to ? [a, a.to] : [a])
        permitted(inside(m, p) && (!visible || visible.has(index(m, p))));
      check(
        g.marks.length < 500 &&
          (host || g.marks.filter((k) => k.author === user).length < (policy.annotations ?? 3)),
        "标注已达上限，请移除旧标注或使用线索板",
      );
      g.marks.push({
        id: randomUUID(),
        author: user,
        scene: a.scene,
        x: a.x,
        y: a.y,
        kind: a.kind,
        text: a.text,
        to: a.to,
      });
      break;
    }
    case "unmark":
      permitted(host || g.marks.some((m) => m.id === a.id && m.author === user));
      g.marks = g.marks.filter((m) => m.id !== a.id);
      break;
    default: {
      const t = actor(g, a.id);
      permitted(host || (!t.hidden && controller(t, c) === user));
      if (a.op === "emotion") {
        t.icon = a.icon;
        if (a.jump) {
          t.jumpId = randomUUID();
          delete t.jumpViewers;
        }
        break;
      }
      if (a.op === "switch") {
        const d = g.designs.find((d) => d.id === a.id);
        check(d?.approved && d.lamp, "光源尚未通过主持审核");
        d.on = a.on;
        break;
      }
      permitted(mayMove(t, g, c));
      if (a.op === "face") {
        t.facing = a.facing;
        break;
      }
      const m = room(g, t.scene);
      if (a.op === "portal") {
        const p = m.portals?.find((p) => same(p, t));
        check(p, "棋子未站在入口");
        const dest = room(g, p.target);
        check(open(g, dest, p.to, [t]), "出口当前不可用");
        assign(t, dest, p.to);
        break;
      }
      check(a.scene === m.id && inside(m, a), "目标超出当前场景");
      const to = s.free ? a : cell(a);
      if (!host && s.fog && s.free) {
        const seen = sight(m, user, g, c);
        if (!seen.has(index(m, to)))
          check(
            stats(t, g, c).vision === 0 && Math.hypot(to.x - t.x, to.y - t.y) <= 1,
            "只能移动到可见区域",
          );
      }
      let cost = Math.hypot(to.x - t.x, to.y - t.y);
      if (!s.free) {
        const mask = host || !s.fog ? null : sight(m, user, g, c);
        // A blind pawn may feel its way one step without disclosing the surrounding cells.
        const blindStep =
          mask && stats(t, g, c).vision === 0 && Math.abs(to.x - t.x) + Math.abs(to.y - t.y) === 1;
        cost = blindStep
          ? open(g, m, to, [t])
            ? 1
            : -1
          : distances(m, t, g, Infinity, mask ? (i) => mask.has(i) : undefined).d[index(m, to)];
        check(cost >= 0, "目标不可到达");
      }
      if (!host && s.turn !== "free") {
        check(cost <= t.remaining + 1e-8, "本回合移动额度不足");
        t.remaining = Math.max(0, t.remaining - cost);
      }
      const dx = to.x - t.x,
        dy = to.y - t.y;
      if (dx || dy) t.facing = Math.abs(dx) > Math.abs(dy) ? (dx < 0 ? 1 : 2) : dy < 0 ? 3 : 0;
      const from = cell(t);
      assign(t, m, to);
      if (!s.free) {
        t.from = from;
        if (a.speed !== undefined && a.speed !== 1) t.moveSpeed = a.speed;
      }
      break;
    }
  }
  explore(g, c);
  g.version++;
}
