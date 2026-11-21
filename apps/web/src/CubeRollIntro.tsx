import { useEffect, useState } from "react";
import { cubeFaces, diceCorners, diceSectors, pointList } from "./dice-layout";
import { DiceNumberFlash, diceNumberDuration } from "./DiceNumberFlash";

const drawEnd = 440;
const cutSpeed = 2;
const cutEnd = drawEnd + 920 / cutSpeed;
const scatterEnd = cutEnd + 660;
const numbersEnd = scatterEnd + diceNumberDuration;
const railsEnd = numbersEnd + 390 / 2;
export const cubeRollDuration = railsEnd;
const clamp = (value: number) => Math.min(1, Math.max(0, value));
const ease = (value: number) => value * value * (3 - 2 * value);
const lerp = (from: number, to: number, progress: number) => from + (to - from) * progress;
const cutLines = ["M0 -156V156", "M-149 86.03L149 -86.03", "M-149 -86.03L149 86.03"];
const cubeOutline = `M${diceCorners.map((point) => point.join(",")).join("L")}Z M0 0L${diceCorners[1].join(",")} M0 0L0 100 M0 0L${diceCorners[5].join(",")}`;

export function DiceRails({ paint, entry = 1 }: { paint: string; entry?: number }) {
  const second = ease(clamp((entry - 0.18) / 0.82));
  return (
    <g className="dice-rails" clipPath={`url(#${paint}-frame)`} aria-hidden="true">
      <path
        className="dice-cross"
        d="M0 -140V140"
        transform={`translate(0 ${-290 * (1 - entry)})`}
      />
      <path
        className="dice-cross"
        d="M-142 81.98L142 -81.98"
        transform={`translate(${-270 * (1 - second)} ${155.88 * (1 - second)})`}
      />
    </g>
  );
}

export function CubeRollIntro({
  start,
  seed,
  dice,
  paint,
  success,
}: {
  start: number;
  seed: number;
  dice: number[];
  paint: string;
  success: boolean;
}) {
  const [elapsed, setElapsed] = useState(() => Math.max(0, performance.now() - start));
  useEffect(() => {
    let frame: number;
    function update(time: number) {
      const progress = Math.max(0, time - start);
      setElapsed(progress);
      if (progress < cubeRollDuration) frame = requestAnimationFrame(update);
    }
    frame = requestAnimationFrame(update);
    return () => cancelAnimationFrame(frame);
  }, [start]);
  const drawing = elapsed < drawEnd;
  const cutting = elapsed >= drawEnd && elapsed < cutEnd;
  const scattering = elapsed >= cutEnd && elapsed < scatterEnd;
  const numbers = elapsed >= scatterEnd && elapsed < numbersEnd;
  const stage = drawing
    ? "cube"
    : cutting
      ? "cut"
      : scattering
        ? "scatter"
        : numbers
          ? "numbers"
          : "rails";
  const spread = 1 - (1 - clamp((elapsed - cutEnd) / (scatterEnd - cutEnd))) ** 3;
  return (
    <g className="cube-roll-intro" data-stage={stage} aria-hidden="true">
      {elapsed < cutEnd ? (
        <>
          {cubeFaces.map((points, index) => (
            <polygon
              key={index}
              className={`cube-face cube-face-${index}`}
              points={pointList(points)}
              opacity={clamp(elapsed / drawEnd)}
            />
          ))}
          <path
            className="cube-outline"
            d={cubeOutline}
            pathLength="1"
            strokeDasharray="1"
            strokeDashoffset={1 - clamp(elapsed / drawEnd)}
          />
        </>
      ) : (
        diceSectors.map((sector, index) => {
          if (elapsed >= scatterEnd)
            return (
              <DiceNumberFlash
                key={index}
                sector={sector}
                paint={paint}
                face={dice[index]}
                index={index}
                seed={seed}
                elapsed={elapsed - scatterEnd}
                pulseTone={!success ? "failure" : dice[index] === 3 ? "success" : "neutral"}
              />
            );
          const points = sector.original.map(([x, y], corner): [number, number] => [
            lerp(x, sector.target[corner][0], spread),
            lerp(y, sector.target[corner][1], spread),
          ]);
          return (
            <g key={index} data-die-index={index}>
              <polygon
                className="dice-tile"
                points={pointList(points)}
                fill={`url(#${paint}-silver)`}
              />
            </g>
          );
        })
      )}
      {cutting && (
        <g className="cube-cut-lines" clipPath={`url(#${paint}-frame)`}>
          {cutLines.map((d, index) => {
            const progress = clamp(((elapsed - drawEnd) * cutSpeed - index * 190) / 530);
            return (
              <path
                key={index}
                d={d}
                pathLength="1"
                strokeDasharray=".62 1.38"
                strokeDashoffset={0.62 - progress * 1.62}
                opacity={Math.sin(progress * Math.PI)}
              />
            );
          })}
        </g>
      )}
      {elapsed >= numbersEnd && (
        <DiceRails
          paint={paint}
          entry={ease(clamp((elapsed - numbersEnd) / (railsEnd - numbersEnd)))}
        />
      )}
    </g>
  );
}
