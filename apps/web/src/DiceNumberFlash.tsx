import { useEffect, useMemo, useState } from "react";
import type { diceSectors } from "./dice-layout";

export const diceNumberDuration = 2000;
export const diceColorDuration = 420;
export const diceAdjustmentDuration = diceNumberDuration + diceColorDuration;
const clamp = (value: number) => Math.min(1, Math.max(0, value));
const ease = (value: number) => value * value * (3 - 2 * value);

// Only the three preview digits use the seed; the fourth is the authoritative result.
function previewFaces(seed: number, index: number, face: number) {
  let state = (seed + index * 977) >>> 0;
  const faces: number[] = [];
  for (let step = 0; step < 3; step++) {
    state = Math.imul(state ^ (state >>> 16), 0x45d9f3b) >>> 0;
    let value = (state % 4) + 1;
    if (value === faces.at(-1)) value = (value % 4) + 1;
    if (step === 2 && value === face) {
      do {
        value = (value % 4) + 1;
      } while (value === faces.at(-1) || value === face);
    }
    faces.push(value);
  }
  return [...faces, face];
}

export function DiceNumberFlash({
  sector,
  paint,
  face,
  index = 0,
  seed = 0,
  start,
  elapsed: externalElapsed,
  tone,
  pulseTone = tone ?? "neutral",
}: {
  sector: (typeof diceSectors)[number];
  paint: string;
  face: number;
  index?: number;
  seed?: number;
  start?: number;
  elapsed?: number;
  tone?: "neutral" | "success" | "failure";
  pulseTone?: "neutral" | "success" | "failure";
}) {
  const [clock, setClock] = useState(() =>
    start === undefined ? 0 : Math.max(0, performance.now() - start),
  );
  const digits = useMemo(() => previewFaces(seed, index, face), [seed, index, face]);
  useEffect(() => {
    if (start === undefined) return;
    let frame: number;
    const update = (time: number) => {
      const next = Math.max(0, time - start);
      setClock(next);
      if (next < diceAdjustmentDuration) frame = requestAnimationFrame(update);
    };
    frame = requestAnimationFrame(update);
    return () => cancelAnimationFrame(frame);
  }, [start]);
  const elapsed = externalElapsed ?? clock;
  const step = Math.min(3, Math.floor(Math.max(0, elapsed) / 500));
  const since = elapsed - step * 500;
  const pulse = clamp((elapsed - 1500) / 500);
  const color =
    tone === undefined ? 0 : ease(clamp((elapsed - diceNumberDuration) / diceColorDuration));
  const colored = tone === "success" || tone === "failure";
  const numberOpacity = colored ? 1 - color : 1;
  return (
    <g
      className={`dice-number-flash pulse-${pulseTone}`}
      data-flash-step={step + 1}
      data-stage={elapsed >= 2000 ? "color" : step === 3 ? "pulse" : "flash"}
      aria-hidden="true"
    >
      <polygon className="dice-tile" points={sector.points} fill={`url(#${paint}-blank)`} />
      {colored && (
        <polygon
          className="dice-tile"
          points={sector.points}
          fill={`url(#${paint}-${tone === "success" ? "success" : "yellow"})`}
          opacity={color}
        />
      )}
      {pulseTone !== "neutral" && elapsed >= 1500 && elapsed < 2000 && (
        <>
          <polygon
            className="dice-final-flash"
            points={sector.points}
            opacity={0.85 * (1 - pulse) ** 2}
          />
          <g
            transform={`translate(${sector.x} ${sector.y}) scale(${1 + ease(pulse) * 0.65}) translate(${-sector.x} ${-sector.y})`}
          >
            <polygon
              className="dice-triangle-echo"
              points={sector.points}
              opacity={0.45 * (1 - pulse) ** 1.4}
            />
          </g>
        </>
      )}
      {step > 0 && since < 140 && (
        <text
          className="dice-number dice-flash-digit"
          x={sector.x}
          y={sector.y}
          textAnchor="middle"
          dominantBaseline="central"
          opacity={(1 - since / 140) * 0.75}
        >
          {digits[step - 1]}
        </text>
      )}
      <g
        transform={`translate(${sector.x} ${sector.y}) scale(${0.72 + 0.28 * ease(clamp(since / 80))})`}
      >
        <text
          className="dice-number dice-flash-digit"
          textAnchor="middle"
          dominantBaseline="central"
          opacity={ease(clamp(since / 35)) * numberOpacity}
        >
          {digits[step]}
        </text>
      </g>
    </g>
  );
}
