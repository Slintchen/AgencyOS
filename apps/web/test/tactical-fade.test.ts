import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { takeWeatherCue, Weather } from "../src/platform/tactical-map/Weather";
import { cell } from "../src/platform/tactical-map/events/samples/rooms";
import {
  hopsAt,
  stepsAt,
  updateMotion,
  type Hop,
  type Walk,
} from "../src/platform/tactical-map/motion";

const fade = { effectId: "opening", effect: "fade", effectDurationMs: 950 };

test("首次进入和重连只还原天气，不挂载历史暗角；本地减动效仍保留静态天气", () => {
  const scene = { ...cell(), id: "cell", weather: "rain", ...fade };
  for (const props of [{}, { restoring: true }, { reducedMotion: true }]) {
    const html = renderToStaticMarkup(createElement(Weather, { scene, volume: 0, ...props }));
    assert.match(html, /tw-atmosphere rain/);
    assert.doesNotMatch(html, /fade|--tw-effect-ms/);
    if (props.reducedMotion) assert.match(html, /data-reduced="true"/);
  }
});

test("新暗角仅消费一次，重连时错过的 ID、重复快照与恢复可见均不补播", () => {
  const last = { current: fade.effectId };
  assert.equal(takeWeatherCue(last, fade, false), undefined);
  const next = { ...fade, effectId: "new" };
  assert.deepEqual(takeWeatherCue(last, next, false), { id: "new", effect: "fade", ms: 950 });
  assert.equal(takeWeatherCue(last, next, false), undefined);
  const missed = { ...fade, effectId: "missed", effect: "thunder" };
  assert.equal(takeWeatherCue(last, missed, true), undefined);
  assert.equal(takeWeatherCue(last, {}, false), undefined);
  assert.equal(takeWeatherCue(last, missed, false), undefined);
  assert.equal(takeWeatherCue(last, { effectId: "fresh", effect: "flash" }, false)?.ms, 200);
});

test("看守走近时切换减动效立即停在最终格；恢复连接或跳过不从旧位置补走", () => {
  const before = cell();
  const guard = { ...before.pawns[0], x: 7, y: 6, hidden: false };
  before.pawns = [guard];
  const moved = { ...guard, y: 4, from: { x: 7, y: 6 }, moveSpeed: 0.75, jumpId: "hop" };
  const after = { ...before, pawns: [moved] };
  const walks = new Map<string, Walk>(),
    hops = new Map<string, Hop>();
  const live = { free: false, still: false },
    still = { free: false, still: true };
  updateMotion(walks, hops, before, after, 0, live);
  assert.equal(stepsAt(walks, 120).get(guard.id)?.y, 5.5);
  assert.ok(hopsAt(hops, 120).has(guard.id));
  updateMotion(walks, hops, after, after, 120, still);
  assert.equal(stepsAt(walks, 120).size + hopsAt(hops, 120).size, 0);
  assert.equal(after.pawns[0].y, 4);
  updateMotion(walks, hops, before, after, 130, still);
  updateMotion(walks, hops, after, { ...after }, 150, live);
  assert.equal(walks.size + hops.size, 0);
  const skipped = { ...after, pawns: [{ ...guard, y: 4 }] };
  updateMotion(walks, hops, before, skipped, 160, live);
  assert.equal(walks.size + hops.size, 0);
});
