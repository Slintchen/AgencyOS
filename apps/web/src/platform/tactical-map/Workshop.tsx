import { useState, useEffect, useRef, useMemo, type ReactNode } from "react";
import {
  Check,
  Dices,
  Download,
  ExternalLink,
  Palette as PaletteIcon,
  RotateCcw,
  ScrollText,
  Shirt,
  Sparkles,
  UserRoundPen,
  X,
} from "lucide-react";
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
  type Look,
} from "./costume";
import { SpriteControls, SpriteWalker, reducedMotion } from "./SpritePlayer";
import { usePacks, StylePicker, Share } from "../character-packs/PackPicker";
import { outfitOf, packLibrary } from "../character-packs/sheet";
import type { Pack } from "../character-packs/archive";
import {
  pawnLook,
  writeRecipe,
} from "../../../../../packages/character-pack-format/character-pack-format.js";
import { RpgMakerGenerator } from "./RpgMakerGenerator";
import "./workshop.css";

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
const pick = <T,>(list: readonly T[]) => list[Math.floor(Math.random() * list.length)];

/** A row of named choices. */
function Chips({
  label,
  choices,
  value,
  set,
}: {
  label: string;
  choices: readonly (readonly [string, string])[];
  value: string;
  set: (value: string) => void;
}) {
  return (
    <fieldset className="ws-group">
      <legend>{label}</legend>
      <div className="ws-chips" role="group" aria-label={label}>
        {choices.map(([id, name]) => (
          <button type="button" key={id} aria-pressed={value === id} onClick={() => set(id)}>
            {name}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

/** A row of colour swatches. */
function Swatches({
  label,
  colors,
  value,
  set,
}: {
  label: string;
  colors: readonly string[];
  value: number;
  set: (index: number) => void;
}) {
  return (
    <fieldset className="ws-group">
      <legend>{label}</legend>
      <div className="ws-swatches" role="group" aria-label={label}>
        {colors.map((color, i) => (
          <button
            type="button"
            key={color + i}
            title={`${label} ${i + 1}`}
            aria-label={`${label} ${i + 1}`}
            aria-pressed={value === i}
            style={{ backgroundColor: color }}
            onClick={() => set(i)}
          >
            {value === i && <Check />}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

/**
 * AgencyOS-64px for a pawn of a map. What the pawn wears is kept as a recipe and not as a picture:
 * the map stays small, and everyone who opens it draws the pawn from their client's own copy.
 */
function OfficialPawn({ current, apply }: { current?: string; apply?: (key: string) => void }) {
  const [pack, setPack] = useState<Pack>();
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    setError("");
    import("../character-packs/official")
      .then(({ officialPack }) => officialPack())
      .then(
        (official) => {
          if (!active) return;
          const look = pawnLook(current);
          const known = look && packLibrary(official).has(look.group);
          setPack(known ? { ...official, outfit: outfitOf(look) } : official);
        },
        (err: Error) => {
          if (active) setError(err.message);
        },
      );
    return () => {
      active = false;
    };
  }, [current, attempt]);
  if (!pack)
    return (
      <div className="cp-info">
        {error ? (
          <>
            <span role="alert">{error}</span>
            <button type="button" onClick={() => setAttempt(attempt + 1)}>
              重试
            </button>
          </>
        ) : (
          <span role="status">正在读取素材…</span>
        )}
      </div>
    );
  const { name, author, license } = pack.manifest;
  return (
    <>
      <div className="cp-info">
        <span>
          <strong>{name}</strong> · 平台内置 · 作者：{author} / {license}
        </span>
      </div>
      <RpgMakerGenerator
        pack={pack}
        back={() => {}}
        actions={(_sheet, ready, _kind, look) => {
          const recipe = look && writeRecipe(look);
          return (
            apply && (
              <button
                type="button"
                className="tm-primary"
                disabled={!ready || !recipe}
                onClick={() => apply(recipe!)}
              >
                <Check />
                应用到棋子
              </button>
            )
          );
        }}
      />
    </>
  );
}

type Tab = "shape" | "color";

/**
 * The character generator: a stage that walks the token in every direction on the left, the
 * choices on the right. `apply` adds 「应用到棋子」; `actions` replaces it (the token catalog's
 * name and save). With an `owner` it also offers the platform's and this browser's character
 * packs, and what is made from those is a finished PNG. A map has no room for pictures and is
 * opened by others: `forMap` offers the built-in pack, whose pawns are recipes.
 */
export function Workshop({
  owner,
  characterName,
  current,
  apply,
  actions,
  defaultMini = false,
  forMap = false,
}: {
  owner?: string;
  characterName?: string;
  current?: string;
  apply?: (key: string) => void;
  actions?: (key: string, ready: boolean, kind?: "generated" | "uploaded") => ReactNode;
  defaultMini?: boolean;
  forMap?: boolean;
}) {
  const [look, setLook] = useState<Look>(() => decodeLook(current) ?? initialLook);
  const [compact, setCompact] = useState(current ? current.startsWith(miniPrefix) : defaultMini);
  const [mini, setMini] = useState(() => decodeMini(current) ?? miniPresets[0]);
  const [playing, setPlaying] = useState(() => !reducedMotion());
  const [speed, setSpeed] = useState(1);
  const [row, setRow] = useState(0);
  const [tab, setTab] = useState<Tab>("shape");
  const [directory, setDirectory] = useState(false);
  const [official, setOfficial] = useState(() => forMap && !!pawnLook(current));
  const packs = usePacks(owner);
  const rpgm = directory && !packs.active;
  const custom = packs.active || rpgm;
  const choices = [
    { key: "mini", name: "Q 版像素", note: "32 px · 小巧可爱" },
    { key: "lpc", name: "LPC", note: "64 px · 写实比例" },
    ...(forMap ? [{ key: "official", name: "AgencyOS-64px", note: "64 px · 官方素材" }] : []),
    ...(actions && !current
      ? [{ key: "mv", name: "RPG Maker MV", note: "本机 Generator 素材" }]
      : []),
    ...packs.options,
  ];
  function choose(value: string) {
    setOfficial(value === "official");
    if (value === "official") return;
    if (["mini", "lpc", "mv"].includes(value)) {
      setDirectory(value === "mv");
      packs.clear();
      if (value !== "mv") setCompact(value === "mini");
    } else {
      setDirectory(false);
      packs.select(value);
    }
  }
  const key = compact ? miniRecipe(mini) : recipe(look),
    url = usePreview(key);
  const frame = compact ? 32 : 64;
  const icons = useMemo(() => miniPresets.map((values) => miniSheet(values, "token")), []);

  function randomize() {
    if (compact) {
      setMini(miniOptions.map((a) => Math.floor(Math.random() * a.length)));
      return;
    }
    const next = { ...look };
    for (const name of partNames) next[name] = pick(Object.keys(options[name]));
    for (const name of colorNames)
      next[name] = Math.floor(Math.random() * (name === "skin" ? skin : palette).length);
    setLook(next);
  }
  function reset() {
    if (compact) setMini(miniPresets[0]);
    else setLook(initialLook);
  }

  return (
    <div className="ws" {...packs.drop}>
      <div className="ws-top">
        <StylePicker
          options={choices}
          value={
            official ? "official" : (packs.active?.key ?? (rpgm ? "mv" : compact ? "mini" : "lpc"))
          }
          onChange={choose}
        />
        <div className="ws-resource-links">
          {packs.tools}
          <a
            className="ws-artist ws-kit-download"
            href="/downloads/AgencyOS-Character-Component-Kit.zip"
            download
            title="包含空白素体与配件模板、制作规格和带许可说明的 LPC 分层样例；不包含 RPG Maker 官方素材"
          >
            <Download />
            下载素体与配套组件制作包
          </a>
          {!custom && !official && (
            <a
              className="ws-artist"
              href={`/character-artist.html?look=${encodeURIComponent(key)}`}
              target="_blank"
              rel="noopener noreferrer"
              title="在画师工作台里逐像素修改（新窗口）"
            >
              <UserRoundPen />
              画师工作台
              <ExternalLink />
            </a>
          )}
        </div>
      </div>
      {packs.details}
      {official ? (
        <OfficialPawn current={current} apply={apply} />
      ) : custom ? (
        <RpgMakerGenerator
          key={packs.active?.revision ?? "mv"}
          pack={packs.active?.pack}
          back={() => setDirectory(false)}
          share={
            packs.sharing && packs.active
              ? (sprite, outfit, ready) => (
                  <Share
                    pack={packs.active!.pack}
                    digest={packs.active!.digest}
                    sprite={sprite}
                    outfit={outfit}
                    name={characterName ?? ""}
                    ready={ready && !packs.busy}
                  />
                )
              : undefined
          }
          actions={(sprite, ready) =>
            actions
              ? actions(sprite, ready && !packs.busy, "uploaded")
              : apply && (
                  <button
                    type="button"
                    className="tm-primary"
                    disabled={!ready || packs.busy}
                    onClick={() => apply(sprite)}
                  >
                    应用到棋子
                  </button>
                )
          }
        />
      ) : (
        <>
          <div className="ws-body">
            <section className="ws-stage-col" aria-label="预览">
              <div className="ws-stage" data-style={compact ? "mini" : "lpc"}>
                {url ? (
                  <SpriteWalker
                    url={url}
                    frame={frame}
                    scale={compact ? 5 : 3}
                    row={row}
                    playing={playing}
                    speed={speed}
                    label="棋子预览"
                  />
                ) : (
                  <span className="ws-stage-note">{url === "" ? "部件加载失败" : "合成中…"}</span>
                )}
                <i className="ws-shadow" aria-hidden="true" />
              </div>
              <SpriteControls
                row={row}
                setRow={setRow}
                playing={playing}
                setPlaying={setPlaying}
                speed={speed}
                setSpeed={setSpeed}
              />
              <div className="ws-stage-actions">
                <button type="button" onClick={randomize}>
                  <Dices />
                  随机一个
                </button>
                <button type="button" onClick={reset}>
                  <RotateCcw />
                  还原
                </button>
              </div>
            </section>
            <section className="ws-controls" aria-label="外观">
              {compact && (
                <div className="ws-presets" role="group" aria-label="快速开始">
                  <span>
                    <Sparkles />
                    快速开始
                  </span>
                  <div>
                    {miniPresets.map((preset, i) => (
                      <button
                        type="button"
                        key={i}
                        title={`预设 ${i + 1}`}
                        aria-pressed={preset.every((v, j) => mini[j] === v)}
                        onClick={() => setMini(preset)}
                      >
                        <img src={icons[i]} alt={`预设 ${i + 1}`} />
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <div className="ws-tabs" role="tablist" aria-label="外观分类">
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === "shape"}
                  onClick={() => setTab("shape")}
                >
                  <Shirt />
                  {compact ? "发型与服装" : "部件"}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === "color"}
                  onClick={() => setTab("color")}
                >
                  <PaletteIcon />
                  配色
                </button>
              </div>
              <div className="ws-panel" role="tabpanel">
                {compact
                  ? miniOptions.map((choices, i) =>
                      (tab === "shape") === i < 4 ? (
                        i < 4 ? (
                          <Chips
                            key={i}
                            label={miniLabels[i]}
                            choices={choices.map((name, j) => [String(j), name] as const)}
                            value={String(mini[i])}
                            set={(v) => setMini(mini.map((x, n) => (n === i ? Number(v) : x)))}
                          />
                        ) : (
                          <Swatches
                            key={i}
                            label={miniLabels[i]}
                            colors={choices.map((hex) => `#${hex}`)}
                            value={mini[i]}
                            set={(j) => setMini(mini.map((x, n) => (n === i ? j : x)))}
                          />
                        )
                      ) : null,
                    )
                  : tab === "shape"
                    ? partNames.map((k) => (
                        <Chips
                          key={k}
                          label={labels[k]}
                          choices={Object.entries(options[k])}
                          value={look[k]}
                          set={(v) => setLook({ ...look, [k]: v })}
                        />
                      ))
                    : colorNames.map((k) => (
                        <Swatches
                          key={k}
                          label={dyes[k]}
                          colors={k === "skin" ? skin : palette}
                          value={look[k]}
                          set={(i) => setLook({ ...look, [k]: i })}
                        />
                      ))}
              </div>
            </section>
          </div>
          <footer className="ws-foot">
            <div className="ws-exports">
              {compact ? (
                <>
                  <button
                    type="button"
                    onClick={() => savePng(miniSheet(mini, "walk"), "walk.png")}
                  >
                    <Download />
                    导出行走图
                  </button>
                  <button
                    type="button"
                    onClick={() => savePng(miniSheet(mini, "token"), "pawn.png")}
                  >
                    <Download />
                    导出正面
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    disabled={!url}
                    onClick={() => savePng(url!, "LPC-pawn.png")}
                  >
                    <Download />
                    导出 PNG
                  </button>
                  <button
                    type="button"
                    title="下载 LPC 素材的署名文件"
                    onClick={async () => {
                      const { default: text } = await import("./art/parts/CREDITS.txt?raw");
                      savePng(
                        "data:text/plain;charset=utf-8," + encodeURIComponent(text),
                        "LPC-CREDITS.txt",
                      );
                    }}
                  >
                    <ScrollText />
                    署名
                  </button>
                </>
              )}
            </div>
            <div className="ws-primary">
              {actions
                ? actions(key, !!url)
                : apply && (
                    <button
                      type="button"
                      className="tm-primary"
                      disabled={!url}
                      onClick={() => apply(key)}
                    >
                      <Check />
                      应用到棋子
                    </button>
                  )}
            </div>
          </footer>
        </>
      )}
    </div>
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
            forMap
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
