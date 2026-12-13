import { useState, useEffect, useLayoutEffect, useRef, Fragment } from "react";
import { Pause, Play, Check, Shirt, Clapperboard, Palette } from "lucide-react";
import { miniOptions } from "../mini";
import { palette, ramps, skin } from "../costume";
import { label, steps, directions, hasInk, type Size } from "./pixels";
import { rampFor, type DocumentState } from "./files";
import { drawCell } from "./Editor";
function Cell({
  image,
  id,
  size,
  scale = 1,
}: {
  image: HTMLCanvasElement;
  id: number;
  size: Size;
  scale?: number;
}) {
  const el = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const ctx = el.current!.getContext("2d")!;
    ctx.clearRect(0, 0, size, size);
    drawCell(ctx, image, id, size);
  }, [image, id, size]);
  return (
    <canvas
      width={size}
      height={size}
      ref={el}
      style={{ width: size * scale, height: size * scale }}
    />
  );
}
export function Preview({
  doc,
  image,
  id,
  select,
  done,
  solo,
  toggle,
}: {
  doc: DocumentState;
  image: HTMLCanvasElement;
  id: number;
  select: (i: number) => void;
  done: number;
  solo: boolean;
  toggle: () => void;
}) {
  const [playing, setPlaying] = useState(
    () => !matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  const [step, setStep] = useState(0);
  const { size, tiles } = doc;
  useEffect(() => {
    if (!playing || id === 13) return;
    const timer = setInterval(() => setStep((i) => (i + 1) % 4), 170);
    return () => clearInterval(timer);
  }, [playing, id]);
  const current = playing && id !== 13 ? id - (id % 3) + [1, 2, 1, 0][step] : id;
  return (
    <aside className="right">
      <section>
        <div className="line">
          <h2>
            <Shirt />
            试穿预览
          </h2>
          <i className="space" />
          <button
            className="small"
            aria-pressed={solo}
            disabled={doc.slot === "whole"}
            onClick={toggle}
          >
            只看素材
          </button>
        </div>
        <div className="stage">
          <div>
            <Cell image={image} id={current} size={size} scale={128 / size} />
            <small>{128 / size}×</small>
          </div>
          <div>
            <Cell image={image} id={current} size={size} />
            <small>1×</small>
          </div>
        </div>
        <div className="line">
          <small>
            {directions[Math.floor(id / 3)]} ·{" "}
            {id === 13 ? "静止" : playing ? "行走中" : steps[id % 3]}
          </small>
          <i className="space" />
          <button className="small" disabled={id === 13} onClick={() => setPlaying(!playing)}>
            {playing && id !== 13 ? (
              <>
                <Pause />
                暂停
              </>
            ) : (
              <>
                <Play />
                行走
              </>
            )}
          </button>
        </div>
      </section>
      <section className="frames">
        <div className="line">
          <h2>
            <Clapperboard />
            动作帧
          </h2>
          <i className="space" />
          <small>
            已绘 <b>{done}</b> / 13
          </small>
        </div>
        <div className="matrix">
          <span />
          {steps.map((s) => (
            <small key={s}>{s}</small>
          ))}
          {directions.map((name, row) => (
            <Fragment key={name}>
              <small>{name}</small>
              {steps.map((s, col) => {
                const i = row * 3 + col;
                if (row === 4 && col !== 1)
                  return (
                    <span key={s} className="empty">
                      —
                    </span>
                  );
                return (
                  <button
                    key={s}
                    title={label(i)}
                    aria-pressed={id === i}
                    onClick={() => select(i)}
                  >
                    <Cell image={image} id={i} size={size} scale={64 / size} />
                    {hasInk(tiles[i]) && <i />}
                  </button>
                );
              })}
            </Fragment>
          ))}
        </div>
      </section>
    </aside>
  );
}

const neutrals = ["#211c2c", "#41435b", "#808598", "#c1c6d4", "#fff5d5"];
export function Colors({
  doc,
  color,
  choose,
  dye,
  setDye,
}: {
  doc: DocumentState;
  color: string;
  choose: (c: string) => void;
  dye: string;
  setDye: (v: string) => void;
}) {
  const ramp = rampFor(doc.slot);
  const standard = ramps[ramp].map((v) => "#" + v.toString(16).padStart(6, "0"));
  const colors = doc.size === 32 ? miniOptions[5].map((v) => "#" + v) : [...palette, "#ffcf70"];
  const targets = ramp === "skin" ? skin : palette;
  const [recent, setRecent] = useState<string[]>([]);
  const [hex, setHex] = useState(color);
  useEffect(() => setHex(color), [color]);
  function swatches(list: string[], name = "") {
    return (
      <div className={`swatches ${name}`}>
        {list.map((c) => (
          <button
            key={c}
            title={c}
            aria-pressed={color === c}
            style={{ backgroundColor: c }}
            onClick={() => choose(c)}
          >
            {color === c && <Check />}
          </button>
        ))}
      </div>
    );
  }
  return (
    <section className="colors">
      <h2>
        <Palette />
        调色板
      </h2>
      <div className="line">
        <input
          type="color"
          aria-label="当前颜色"
          value={color}
          onChange={(e) => choose(e.target.value)}
        />
        <input
          className="hex"
          spellCheck={false}
          value={hex}
          aria-label="十六进制颜色"
          maxLength={7}
          onChange={(e) => {
            const next = e.target.value;
            setHex(next);
            if (/^#?[0-9a-f]{6}$/i.test(next)) choose("#" + next.slice(-6).toLowerCase());
          }}
          onBlur={() => setHex(color)}
        />
        <button
          title="收藏当前颜色（本次打开有效）"
          onClick={() => setRecent([color, ...recent.filter((c) => c !== color)].slice(0, 10))}
        >
          ＋
        </button>
      </div>
      {recent.length > 0 && swatches(recent, "recent")}
      {swatches([...neutrals, ...colors], "basic")}
      {doc.size === 64 ? (
        <>
          <small>LPC · {{ hair: "发色", cloth: "布料", skin: "肤色" }[ramp]}换色色阶</small>
          {swatches(standard)}
          <label className="line">
            预览换色
            <select aria-label="预览换色" value={dye} onChange={(e) => setDye(e.target.value)}>
              <option value="">原色</option>
              {targets.map((v, i) => (
                <option value={v} key={v}>
                  {
                    (ramp === "skin"
                      ? ["浅杏", "蜜桃", "暖棕", "栗色", "深棕"]
                      : ["深灰", "咖啡", "赤陶", "金黄", "象牙", "湖蓝", "松绿", "玫红", "紫罗兰"])[
                      i
                    ]
                  }
                </option>
              ))}
            </select>
          </label>
        </>
      ) : (
        <>
          <small>Q 版 · 肤色</small>
          {swatches(miniOptions[4].map((v) => "#" + v))}
        </>
      )}
    </section>
  );
}
