import { useEffect, useState, type CSSProperties } from "react";
import { Pause, Play } from "lucide-react";

// A token's sprite sheet: three columns, five rows (down, left, right, up, and the downed pose in
// the middle of the fifth row). Walking steps through columns 0, 1, 2, 1.
export const walkCycle = [0, 1, 2, 1] as const;
export const rowNames = ["正面", "向左", "向右", "背面", "倒地"] as const;
export const reducedMotion = () =>
  typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/** One frame of a sheet, drawn pixel-sharp at `scale` times its size. */
export function SpriteFrame({
  url,
  frame,
  scale,
  row = 0,
  column = 1,
  className = "",
  label,
}: {
  url?: string;
  frame: number;
  scale: number;
  row?: number;
  column?: number;
  className?: string;
  label?: string;
}) {
  const style: CSSProperties = {
    width: frame * scale,
    height: frame * scale,
    backgroundImage: url ? `url(${url})` : undefined,
    backgroundSize: "300% 500%",
    backgroundPosition: `${column * 50}% ${row * 25}%`,
  };
  return (
    <span
      className={`sprite-frame ${className}`}
      style={style}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    />
  );
}

/** A frame that walks while `playing`; `still` pins one column (a picked frame). */
export function SpriteWalker({
  url,
  frame,
  scale,
  row,
  playing,
  speed = 1,
  still,
  className,
  label,
}: {
  url?: string;
  frame: number;
  scale: number;
  row: number;
  playing: boolean;
  speed?: number;
  still?: number;
  className?: string;
  label?: string;
}) {
  const [step, setStep] = useState(0);
  const moving = playing && row !== 4 && still === undefined;
  useEffect(() => {
    if (!moving) return;
    const id = setInterval(() => setStep((s) => (s + 1) % walkCycle.length), 180 / speed);
    return () => clearInterval(id);
  }, [moving, speed]);
  const column = still ?? (row === 4 ? 1 : moving ? walkCycle[step] : 1);
  return (
    <SpriteFrame
      url={url}
      frame={frame}
      scale={scale}
      row={row}
      column={column}
      className={className}
      label={label}
    />
  );
}

/** The player's controls: direction, play and pause, speed. */
export function SpriteControls({
  row,
  setRow,
  playing,
  setPlaying,
  speed,
  setSpeed,
}: {
  row: number;
  setRow: (row: number) => void;
  playing: boolean;
  setPlaying: (playing: boolean) => void;
  speed?: number;
  setSpeed?: (speed: number) => void;
}) {
  return (
    <div className="sprite-controls">
      <div className="sprite-rows" role="group" aria-label="朝向">
        {rowNames.map((name, i) => (
          <button
            type="button"
            key={name}
            aria-pressed={row === i}
            onClick={() => setRow(i)}
            title={name}
          >
            {name}
          </button>
        ))}
      </div>
      <div className="sprite-playback">
        <button
          type="button"
          className="sprite-play"
          aria-label={playing ? "暂停" : "播放"}
          title={playing ? "暂停" : "播放"}
          disabled={row === 4}
          onClick={() => setPlaying(!playing)}
        >
          {playing && row !== 4 ? <Pause /> : <Play />}
        </button>
        {setSpeed && (
          <div className="sprite-speed" role="group" aria-label="速度">
            {[
              [0.5, "慢"],
              [1, "中"],
              [2, "快"],
            ].map(([value, name]) => (
              <button
                type="button"
                key={name}
                aria-pressed={speed === value}
                onClick={() => setSpeed(value as number)}
              >
                {name}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * The whole sheet with its fifteen frames outlined. Picking a frame shows it in the player;
 * the downed row has only its middle frame.
 */
export function SpriteSheet({
  url,
  frame,
  scale,
  picked,
  pick,
  row,
}: {
  url?: string;
  frame: number;
  scale: number;
  picked?: { row: number; column: number };
  pick: (cell: { row: number; column: number } | undefined) => void;
  row: number;
}) {
  const size = frame * scale;
  return (
    <div className="sprite-sheet" role="group" aria-label="精灵图">
      {rowNames.map((name, r) => (
        <div key={name} className="sprite-sheet-row" data-active={r === row || undefined}>
          <span className="sprite-sheet-label">{name}</span>
          {[0, 1, 2].map((c) => {
            const empty = r === 4 && c !== 1;
            const on = picked?.row === r && picked.column === c;
            return (
              <button
                type="button"
                key={c}
                className="sprite-cell"
                disabled={empty}
                aria-pressed={on}
                aria-label={`${name} 第 ${c + 1} 帧`}
                style={{ width: size + 6, height: size + 6 }}
                onClick={() => pick(on ? undefined : { row: r, column: c })}
              >
                {!empty && <SpriteFrame url={url} frame={frame} scale={scale} row={r} column={c} />}
              </button>
            );
          })}
        </div>
      ))}
    </div>
  );
}
