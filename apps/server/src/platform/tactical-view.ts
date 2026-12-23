import {
  cardOf,
  cell,
  controller,
  index,
  layers,
  stats,
  mayMove,
  type Scene,
  type Point,
  type Token,
  type CueAudience,
  type Context,
  type Game,
} from "./tactical-model.js";
import type { TacticalEventAudience } from "./tactical-events.js";

/** Shared sight never substitutes for having a visible pawn on this map. */
export function inAudience(target: TacticalEventAudience, game: Game | undefined, viewer: Context) {
  if (target.kind === "host" || !viewer.players.includes(viewer.user)) return false;
  if (target.kind === "table") return true;
  if (!game?.settings.enabled || !(viewer.active || viewer.ended)) return false;
  return (
    game.scenes.some((item) => item.id === target.scene) &&
    game.tokens.some(
      (token) =>
        token.scene === target.scene &&
        !token.hidden &&
        (target.kind !== "faction" || token.faction === target.faction) &&
        controller(token, viewer) === viewer.user,
    )
  );
}

// Traverse between cell centers. A wall cell is visible, everything behind it is not.
export function line(m: Scene, a: Point, b: Point, blocks: number[]) {
  let { x, y } = cell(a);
  const end = cell(b),
    dx = end.x - x,
    dy = end.y - y;
  const sx = Math.sign(dx),
    sy = Math.sign(dy);
  let ix = 0,
    iy = 0;
  const solid = (x: number, y: number) => !!blocks[y * m.width + x];
  while (x !== end.x || y !== end.y) {
    const side = (2 * ix + 1) * Math.abs(dy) - (2 * iy + 1) * Math.abs(dx);
    if (side === 0 && solid(x + sx, y) && solid(x, y + sy)) return false;
    if (side <= 0) {
      x += sx;
      ix++;
    }
    if (side >= 0) {
      y += sy;
      iy++;
    }
    if ((x !== end.x || y !== end.y) && solid(x, y)) return false;
  }
  return true;
}
export function sight(m: Scene, viewer: string, g: Game, c: Context) {
  const mask = new Set<number>(),
    s = g.settings;
  const all = g.tokens.filter((t) => t.scene === m.id && !t.hidden && controller(t, c));
  const own = all.filter((t) => controller(t, c) === viewer);
  if (!own.length) return mask;
  function illuminate(p: Point, r: number, angle: number, facing: number) {
    const center = cell(p),
      walls = m.opaque ?? m.blocked;
    const threshold = Math.cos((angle * Math.PI) / 360);
    for (let y = Math.max(0, center.y - r); y <= Math.min(m.height - 1, center.y + r); y++)
      for (let x = Math.max(0, center.x - r); x <= Math.min(m.width - 1, center.x + r); x++) {
        const i = y * m.width + x;
        if (mask.has(i)) continue;
        const dx = x - center.x,
          dy = y - center.y,
          d = Math.hypot(dx, dy);
        if (d > r || [dy, -dx, dx, -dy][facing] < d * threshold - 1e-8) continue;
        if (line(m, p, { x, y }, walls)) mask.add(i);
      }
  }
  let canSee = false;
  for (const t of all) {
    if (s.share === "individual" && !own.includes(t)) continue;
    if (s.share === "faction" && !own.some((q) => q.faction === t.faction)) continue;
    const st = stats(t, g, c);
    if (st.down && s.downVision === "none") continue;
    canSee = true;
    illuminate(t, st.vision, s.shape === "circle" ? 360 : s.angle, t.facing);
    const d = g.designs.find((d) => d.id === t.id);
    if (d?.lamp && d.approved && d.on) illuminate(t, d.lamp.range, d.lamp.angle, t.facing);
  }
  if (canSee) for (const l of m.lights ?? []) if (l.on) illuminate(l, l.range, l.angle, l.facing);
  return mask;
}
function hiddenItems(m: Scene, user: string) {
  const secret = new Set(m.secrets);
  for (const reveal of m.privateItems ?? [])
    if (reveal.users.includes(user)) secret.delete(reveal.i);
  return secret;
}
function terrain(m: Scene, i: number, hidden: Set<number>) {
  const secret = hidden.has(i);
  return layers.map((k) => (secret && (k === "objects" || k === "props") ? 0 : m[k][i]));
}
export function explore(g: Game, c: Context) {
  if (!g.settings.fog || !g.settings.remember || !c.active) return;
  for (const m of g.scenes)
    for (const user of c.players) {
      const mask = sight(m, user, g, c);
      if (!mask.size) continue;
      let memo = g.memory.find((v) => v.scene === m.id && v.user === user);
      if (!memo) {
        memo = { scene: m.id, user, seen: {} };
        g.memory.push(memo);
      }
      const hidden = hiddenItems(m, user);
      for (const i of mask) memo.seen[i] = terrain(m, i, hidden);
    }
}
// Canonical server path cost and the public reachable overlay use the same four-neighbor rule.
export function distances(
  m: Scene,
  t: Token,
  g: Game,
  limit: number,
  known?: (i: number) => boolean,
) {
  const occupied = new Set(
    g.tokens
      .filter((q) => q !== t && q.scene === m.id && !q.hidden && (!known || known(index(m, q))))
      .map((q) => index(m, q)),
  );
  const start = index(m, t),
    queue = [start],
    d = new Int32Array(m.width * m.height).fill(-1);
  d[start] = 0;
  for (let n = 0; n < queue.length; n++) {
    const cur = queue[n];
    if (d[cur] + 1 > limit) continue;
    for (const i of [
      cur - m.width,
      cur + m.width,
      cur % m.width ? cur - 1 : -1,
      (cur + 1) % m.width ? cur + 1 : -1,
    ]) {
      if (
        i < 0 ||
        i >= d.length ||
        d[i] !== -1 ||
        m.blocked[i] ||
        occupied.has(i) ||
        (known && !known(i))
      )
        continue;
      d[i] = d[cur] + 1;
      queue.push(i);
    }
  }
  return { d, queue };
}
export function project(g: Game, c: Context) {
  const { host, user, active } = c,
    s = g.settings;
  // A visible world change is not permission to see its one-off animation.
  const mayWatch = (cue?: CueAudience) =>
    host || !cue || (active && cue.visibleTo.includes(user) && inAudience(cue.audience, g, c));
  const mine = (t: Token) => controller(t, c) === user && !t.hidden;
  const allowed = g.scenes.filter(
    (m) =>
      host ||
      ((active || c.ended) && s.enabled && g.tokens.some((t) => mine(t) && t.scene === m.id)),
  );
  const cards = c.cards
    .filter((card) => host || card.owner === user)
    .map((card) => ({ ...card, bars: card.bars?.filter((b) => host || b.see !== "hosts") }));
  const designs = g.designs.filter((d) => cards.some((card) => card.id === d.id));
  const scenes = allowed.map((m) => {
    const view = !host && s.fog ? sight(m, user, g, c) : null;
    const memo = s.remember
      ? g.memory.find((v) => v.scene === m.id && v.user === user)?.seen
      : undefined;
    const hidden = hiddenItems(m, user);
    const known = (i: number) => !view || view.has(i);
    const current = (p: Point) => known(index(m, p));
    const showEffect =
      mayWatch(m.effectViewers) &&
      (host || m.effectCell === undefined || (known(m.effectCell) && !hidden.has(m.effectCell)));
    const tokens = g.tokens.filter(
      (t) => t.scene === m.id && (host || (!t.hidden && (mine(t) || current(t)))),
    );
    const pawns = tokens.map((t) => {
      const card = cardOf(t, c),
        st = stats(t, g, c),
        design = g.designs.find((d) => d.id === t.id),
        controls = host || mine(t);
      const lamp =
        controls && design?.lamp && design.approved && design.on ? design.lamp : undefined;
      const moving = !c.ended && mayMove(t, g, c);
      const range =
        moving && s.turn !== "free" && g.round && !s.free
          ? distances(m, t, g, t.remaining, known).queue
          : undefined;
      const p = cell(t);
      const showWalk = t.from && mayWatch(t.walkViewers) && (controls || current(t.from));
      return {
        id: t.id,
        name: card?.name ?? t.name,
        ...p,
        offset: { x: t.x - p.x, y: t.y - p.y },
        portrait: t.portrait,
        sprite: design?.sprite ?? t.sprite,
        facing: t.facing,
        // Where a walk began, for drawing it. Others see it only from a cell in their sight.
        from: showWalk ? t.from : undefined,
        moveSpeed: showWalk ? t.moveSpeed : undefined,
        jumpId: mayWatch(t.jumpViewers) ? t.jumpId : undefined,
        hidden: t.hidden,
        locked: !moving,
        player: moving,
        icon: t.icon,
        down: st.down,
        bars: card?.bars
          ?.filter((b) => host || b.see === "all" || (b.see === "owner" && card.owner === user))
          .map((b) =>
            host ? b : { name: b.name, current: b.current, max: b.max, see: b.see, color: b.color },
          ),
        lamp,
        ...(controls
          ? {
              move: st.move,
              remaining: t.remaining,
              vision: st.vision,
              range,
              controls: true,
              canSwitch: !!design?.approved,
              on: design?.on,
            }
          : {}),
        ...(host
          ? {
              controller: controller(t, c),
              owner: card?.owner,
              faction: t.faction,
              held: t.locked,
              override: t.override,
            }
          : {}),
        portal: m.portals?.some((p) => index(m, p) === index(m, t)) && controls && moving,
      };
    });
    const fog: number[] = [],
      tiles = {
        ground: [] as number[],
        rugs: [] as number[],
        objects: [] as number[],
        props: [] as number[],
        blocked: [] as number[],
      };
    for (let i = 0; i < m.width * m.height; i++) {
      if (host) {
        fog.push(2);
        continue;
      }
      const seen = known(i),
        cell = seen ? terrain(m, i, hidden) : memo?.[i];
      fog.push(seen ? 2 : cell ? 1 : 0);
      layers.forEach((k, j) => tiles[k].push(cell?.[j] ?? 0));
    }
    const underlay = m.underlay?.map((tile, i) => (fog[i] ? tile : 0));
    const pictures: Record<string, string> = {};
    if (m.pictures)
      for (const layer of [
        underlay ?? [],
        ...layers.slice(0, 4).map((k) => (host ? m[k] : tiles[k])),
      ]) {
        for (const tile of layer) {
          const raw = tile % 100_000_000;
          if (m.pictures[raw]) pictures[raw] = m.pictures[raw];
        }
      }
    return {
      underlay,
      pictures,
      id: m.id,
      name: m.name,
      width: m.width,
      height: m.height,
      ...(host
        ? {
            ground: m.ground,
            rugs: m.rugs,
            objects: m.objects,
            props: m.props,
            blocked: m.blocked,
            opaque: m.opaque,
            portals: m.portals,
            spawns: m.spawns,
            secrets: m.secrets,
            privateItems: m.privateItems,
          }
        : tiles),
      fog,
      pawns,
      lights: m.lights?.filter((l) => host || (l.on && current(l))),
      marks: g.marks.filter((a) => a.scene === m.id && current(a) && (!a.to || current(a.to))),
      weather: m.weather,
      effect: showEffect ? m.effect : undefined,
      effectId: showEffect ? m.effectId : undefined,
      effectDurationMs: showEffect ? m.effectDurationMs : undefined,
    };
  });
  return {
    version: g.version,
    settings: s,
    policy: c.policy,
    supports: { sceneChat: !!c.sceneChat },
    ...(c.movementLocked ? { movementLocked: true } : {}),
    round: g.round,
    turnId:
      host || scenes.some((m) => m.pawns.some((p) => p.id === g.turnId)) ? g.turnId : undefined,
    scenes,
    cards,
    designs,
    order: host ? g.tokens.map((t) => t.id) : undefined,
  };
}
