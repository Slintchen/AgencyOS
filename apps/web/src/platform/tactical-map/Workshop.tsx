import { useState, useEffect, useRef, useMemo } from "react";
import { Check, Download, Shuffle, UserRoundPen, X, ScrollText, RotateCcw } from "lucide-react";
import { decodeMini, miniSheet, miniOptions, miniPresets, miniRecipe, miniPrefix } from "./mini";
import {
  initialLook,
  decodeLook,
  compose,
  isCustomSprite,
  options,
  dyes,
  partNames,
  colorNames,
  palette,
  skin,
  recipe,
} from "./costume";

export function usePreview(key?: string) {
  const [result, setResult] = useState<{ key: string; url: string }>();
  useEffect(() => {
    if (!isCustomSprite(key)) return;
    let active = true;
    compose(key).then(
      (url) => {
        if (active) setResult({ key, url });
      },
      () => {
        if (active) setResult({ key, url: "" });
      },
    );
    return () => {
      active = false;
    };
  }, [key]);
  return result?.key === key ? result?.url : undefined;
}
const labels = { body: "身体", hair: "发型", top: "上装", leg: "下装", feet: "鞋履" };
const miniLabels = ["发型", "头饰", "服装", "脸部", "肤色", "发色", "主色", "配色"];
function savePng(url: string, name: string) {
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
}
function MiniControls({
  look,
  setLook,
  apply,
}: {
  look: number[];
  setLook: (next: number[]) => void;
  apply?: (key: string) => void;
}) {
  const icons = useMemo(() => miniPresets.map((values) => miniSheet(values, "token")), []);
  return (
    <section className="tm-mini">
      <div className="tm-row">
        <h3>试穿预设</h3>
        <div className="tm-mini-actions">
          <button onClick={() => setLook(miniPresets[0])}>
            <RotateCcw />
            还原
          </button>
          <button
            onClick={() => setLook(miniOptions.map((a) => Math.floor(Math.random() * a.length)))}
          >
            <Shuffle />
            随机生成
          </button>
        </div>
      </div>
      <div className="tm-mini-presets">
        {miniPresets.map((preset, i) => (
          <button
            key={i}
            title={`预设 ${i + 1}`}
            aria-pressed={preset.every((v, j) => look[j] === v)}
            onClick={() => setLook(preset)}
          >
            <img src={icons[i]} alt={`预设 ${i + 1}`} />
          </button>
        ))}
      </div>
      {miniOptions.map((choices, i) => (
        <div key={i} className="tm-choice">
          {miniLabels[i]}
          <div
            className={i < 4 ? "tm-mini-parts" : "tm-dyes"}
            role="group"
            aria-label={miniLabels[i]}
          >
            {choices.map((label, j) => {
              const name = i < 4 ? label : `${miniLabels[i]} ${j + 1}`;
              return (
                <button
                  key={j}
                  title={name}
                  aria-label={name}
                  aria-pressed={look[i] === j}
                  style={i >= 4 ? { backgroundColor: `#${label}` } : undefined}
                  onClick={() => setLook(look.map((v, n) => (i === n ? j : v)))}
                >
                  {i < 4 ? label : null}
                </button>
              );
            })}
          </div>
        </div>
      ))}
      <div className="tm-actions">
        <button onClick={() => savePng(miniSheet(look, "token"), "pawn.png")}>
          <Download />
          导出正面棋子
        </button>
        <button
          className={apply ? "" : "tm-primary"}
          onClick={() => savePng(miniSheet(look, "walk"), "walk.png")}
        >
          <Download />
          导出行走图 PNG
        </button>
        {apply && (
          <button className="tm-primary" onClick={() => apply(miniRecipe(look))}>
            <Check />
            应用到棋子
          </button>
        )}
      </div>
    </section>
  );
}
export function Workshop({
  current,
  apply,
  defaultMini = false,
}: {
  current?: string;
  apply?: (key: string) => void;
  defaultMini?: boolean;
}) {
  const [look, setLook] = useState(() => decodeLook(current) ?? initialLook);
  const [compact, setCompact] = useState(current ? current.startsWith(miniPrefix) : defaultMini);
  const [mini, setMini] = useState(() => decodeMini(current) ?? miniPresets[0]);
  const [playing, setPlaying] = useState(
    () => !matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  const key = compact ? miniRecipe(mini) : recipe(look),
    url = usePreview(key);
  const [row, setRow] = useState(0);
  function randomize() {
    const next = { ...look };
    for (const name of partNames) {
      const list = Object.keys(options[name]);
      next[name] = list[Math.floor(Math.random() * list.length)];
    }
    for (const name of colorNames)
      next[name] = Math.floor(Math.random() * (name === "skin" ? skin : palette).length);
    setLook(next);
  }
  return (
    <>
      <div className="tm-segment tm-styles" role="group" aria-label="角色画风">
        <button aria-pressed={compact} onClick={() => setCompact(true)}>
          Q 版像素 · 32 px
        </button>
        <button aria-pressed={!compact} onClick={() => setCompact(false)}>
          LPC · 64 px
        </button>
        <a
          className="tm-artist"
          href={`/character-artist.html?look=${encodeURIComponent(key)}`}
          target="_blank"
          rel="noopener noreferrer"
        >
          <UserRoundPen />
          画师工作台
        </a>
      </div>
      <div className="tm-workshop">
        <section>
          <div className="tm-figure">
            {url ? (
              <div
                key={row}
                className={row === 4 || !playing ? "" : "stepping"}
                style={{ backgroundImage: `url(${url})`, backgroundPositionY: `${row * 25}%` }}
              />
            ) : url === "" ? (
              "部件加载失败"
            ) : (
              "合成中…"
            )}
            <button className="tm-play" disabled={row === 4} onClick={() => setPlaying(!playing)}>
              {playing && row !== 4 ? "暂停" : "行走"}
            </button>
          </div>
          <div className="tm-directions">
            {["正面", "左", "右", "背面", "倒地"].map((name, i) => (
              <button key={name} aria-pressed={row === i} onClick={() => setRow(i)}>
                {name}
              </button>
            ))}
          </div>
          <div className="tm-strip">
            {url && <img src={url} width="144" height="240" alt="四向三帧和倒地姿势" />}
          </div>
        </section>
        {compact ? (
          <MiniControls look={mini} setLook={setMini} apply={apply} />
        ) : (
          <section>
            <div className="tm-row">
              <h3>人物部件</h3>
              <button onClick={randomize}>
                <Shuffle />
                随机生成
              </button>
            </div>
            {partNames.map((k) => (
              <label className="tm-choice" key={k}>
                {labels[k]}
                <select value={look[k]} onChange={(e) => setLook({ ...look, [k]: e.target.value })}>
                  {Object.entries(options[k]).map(([id, name]) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
            ))}
            {colorNames.map((k) => (
              <div className="tm-choice" key={k}>
                {dyes[k]}
                <div className="tm-dyes">
                  {(k === "skin" ? skin : palette).map((color, i) => (
                    <button
                      key={color}
                      title={`${dyes[k]} ${i + 1}`}
                      aria-pressed={look[k] === i}
                      style={{ background: color }}
                      onClick={() => setLook({ ...look, [k]: i })}
                    >
                      {look[k] === i && <Check />}
                    </button>
                  ))}
                </div>
              </div>
            ))}
            <div className="tm-actions">
              <button
                title="下载署名文件"
                onClick={async () => {
                  const { default: text } = await import("./art/parts/CREDITS.txt?raw");
                  const a = document.createElement("a");
                  a.href = "data:text/plain;charset=utf-8," + encodeURIComponent(text);
                  a.download = "LPC-CREDITS.txt";
                  a.click();
                }}
              >
                <ScrollText />
                署名
              </button>
              <button disabled={!url} onClick={() => savePng(url!, "LPC-pawn.png")}>
                <Download />
                导出 PNG
              </button>
              {apply && (
                <button className="tm-primary" disabled={!url} onClick={() => apply(key)}>
                  <Check />
                  应用到棋子
                </button>
              )}
            </div>
          </section>
        )}
      </div>
    </>
  );
}
export function Tailor({ current, apply }: { current?: string; apply: (key: string) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        className="tm-tailor"
        onClick={() => {
          setOpen(true);
          dialog.current?.showModal();
        }}
      >
        <UserRoundPen />
        角色生成器
      </button>
      <dialog
        ref={dialog}
        aria-label="角色生成器"
        className="tm-fitting"
        onClose={() => setOpen(false)}
      >
        <div className="tm-row">
          <h2>角色生成器</h2>
          <button title="关闭" onClick={() => dialog.current?.close()}>
            <X />
          </button>
        </div>
        {open && (
          <Workshop
            current={current}
            apply={(key) => {
              apply(key);
              dialog.current?.close();
            }}
          />
        )}
      </dialog>
    </>
  );
}
