import { useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  ChevronLeft,
  ChevronRight,
  PenTool,
  Move,
  ArrowUp,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  CircleHelp,
  ClipboardPaste,
  Copy,
  Download,
  FlipHorizontal2,
  ImagePlus,
  Layers,
  LayoutGrid,
  Trash2,
  Upload,
  Check,
  ArrowRightLeft,
  RotateCcw,
  UserRound,
} from "lucide-react";
import { decodeLook, recipe } from "../costume";
import { miniPresets, miniRecipe } from "../mini";
import {
  available,
  blank,
  frames,
  hasInk,
  label,
  mirror,
  nudge,
  slots,
  type Frame,
  type Size,
  type Slot,
} from "./pixels";
import {
  combine,
  decodePng,
  deserialize,
  fresh,
  mannequin,
  readPng,
  sheet,
  type Base,
} from "./files";
import { useDraft } from "./draft";
import { Editor } from "./Editor";
import { Colors, Preview } from "./Panels";
import { Modal, Templates, Delivery, Help } from "./Dialogs";
import "./style.css";
import "./tablet.css";

function Studio() {
  const { doc, busy, setBusy, saved, load, edit, undo, redo, message, notify } = useDraft();
  const { size, slot, look, tiles, reference, plain } = doc;
  const [modal, open] = useState<"绘制模板" | "导出素材" | "使用说明">();
  const [dock, setDock] = useState("动作");
  const [penOnly, lock] = useState(false);
  const [adjust, adjusting] = useState(false);
  const [id, select] = useState(1);
  const [base, setBase] = useState<Base>();
  const [opacity, setOpacity] = useState(75);
  const [solo, setSolo] = useState(false);
  const [dye, setDye] = useState("");
  const [tool, setTool] = useState(0);
  const [color, choose] = useState("#dfa449");
  const [clipboard, copy] = useState<Frame>();
  const [stroke, show] = useState<Frame>();
  const working = useRef<Frame | undefined>(undefined);
  const upload = useRef<HTMLInputElement>(null);
  const bottom = useRef<HTMLInputElement>(null);
  const lpc = decodeLook(look);
  const preset = miniPresets.findIndex((p) => miniRecipe(p) === look);
  useEffect(() => {
    let active = true;
    setBase(undefined);
    mannequin(size, slot, look, reference, plain).then(
      (v) => {
        if (active) setBase(v);
      },
      () => {
        if (active) notify("人偶无法加载，可继续绘制或导入自定义底图。");
      },
    );
    return () => {
      active = false;
    };
  }, [size, slot, look, reference, plain, notify]);
  useEffect(() => {
    setDye("");
    setSolo(false);
    select(1);
  }, [size, slot]);
  const model = useMemo(() => combine(size, base), [size, base]);
  const live = useMemo(
    () => (stroke ? { ...doc, tiles: tiles.map((f, i) => (i === id ? stroke : f)) } : doc),
    [doc, tiles, stroke, id],
  );
  const layer = useMemo(() => sheet(live), [live]);
  const image = useMemo(() => {
    const pixels = dye ? sheet(live, 5, dye) : layer;
    return solo || slot === "whole" ? pixels : combine(size, base, pixels);
  }, [live, size, base, dye, layer, slot, solo]);
  const done = frames.filter((i) => hasInk(live.tiles[i])).length;
  function change(n: Size, part: Slot) {
    if (size === n && part === slot) return;
    const next = fresh(
      n,
      available(n).includes(part) ? part : "hat",
      size === n ? look : undefined,
    );
    if (size === n) {
      next.reference = reference;
      next.plain = plain;
    }
    void load(next);
  }
  function replace(tile: Frame) {
    edit({ tiles: tiles.map((f, i) => (i === id ? tile : f)) });
  }
  function finish() {
    const next = working.current;
    if (next && next.some((v, i) => v !== tiles[id][i])) replace(next);
    working.current = undefined;
    show(undefined);
  }
  function reflect() {
    const source = id < 6 ? 3 : 6,
      target = source === 3 ? 6 : 3;
    const next = tiles.slice();
    for (let i = 0; i < 3; i++) next[target + i] = mirror(tiles[source + i], size);
    edit({ tiles: next });
    select(target + (id % 3));
  }
  async function importFile(file: File, under = false) {
    setBusy(true);
    try {
      if (file.size > 4_000_000) throw Error("文件过大，请使用原始像素尺寸的素材或工程。");
      if (!under && /\.json$/i.test(file.name)) {
        const data = await deserialize(await file.text());
        await load(data, data);
        return;
      }
      const { kind, read, image } = await decodePng(await readPng(file), size, !under);
      if (under) edit({ reference: image.toDataURL() });
      else if (kind === "single") replace(read(0));
      else edit({ tiles: tiles.map((f, i) => (i === 13 && kind === "walk" ? f : read(i))) });
      notify(
        under
          ? "已替换参考底图"
          : kind === "single"
            ? "已导入当前帧，可撤销"
            : kind === "walk"
              ? "已替换四向行走帧，保留倒地帧"
              : "已导入完整图集，可撤销",
      );
    } catch (e) {
      notify(e instanceof Error ? e.message : "无法导入文件");
    } finally {
      setBusy(false);
    }
  }
  function pick(next: string) {
    choose(next);
    if (tool === 3 || tool === 1) setTool(0);
  }
  const side = id >= 3 && id < 9;
  return (
    <>
      <header className="line" inert={busy}>
        <div className="brand">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path
              fill="currentColor"
              d="M3 3h8v8H3zM3 13h8v8H3zM13 13h8v8h-8zM16 1h5v3h2v5h-5V7h-3V4h1z"
            />
          </svg>
          <h1>画师工作台</h1>
          <span>AgencyOS</span>
        </div>
        <small className={saved ? "status" : "status warning"}>
          {saved ? (
            <>
              <Check />
              本机已保存
            </>
          ) : busy ? (
            "读取中…"
          ) : (
            "请保存工程备份"
          )}
        </small>
        <i className="space" />
        <button title="使用说明" onClick={() => open("使用说明")}>
          <CircleHelp />
          <span>使用说明</span>
        </button>
        <button disabled={!base} onClick={() => open("绘制模板")}>
          <LayoutGrid />
          绘制模板
        </button>
        <button
          onClick={() => upload.current?.click()}
          title="导入单帧、图集 PNG 或工作台 JSON 工程"
        >
          <Upload />
          导入
        </button>
        <button className="primary" onClick={() => open("导出素材")}>
          <Download />
          导出素材
        </button>
        <input
          hidden
          ref={upload}
          type="file"
          accept=".png,.json"
          aria-label="导入 PNG 或工程"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void importFile(file);
            e.target.value = "";
          }}
        />
        <input
          hidden
          ref={bottom}
          type="file"
          accept=".png"
          aria-label="自定义参考图集"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void importFile(file, true);
            e.target.value = "";
          }}
        />
      </header>
      <main aria-busy={busy} inert={busy} data-dock={dock}>
        <nav className="tablet dock" aria-label="画师面板">
          {["部件", "调色", "动作"].map((name) => (
            <button key={name} aria-pressed={dock === name} onClick={() => setDock(name)}>
              {name === "调色" && <i style={{ backgroundColor: color }} />}
              {name}
            </button>
          ))}
        </nav>
        <aside className="left">
          <section>
            <div className="line">
              <h2>
                <Layers />
                绘制部件
              </h2>
              <i className="space" />
              <button
                className="small"
                title="清空所有帧，保留参考人偶"
                onClick={() => {
                  if (
                    done &&
                    !confirm("将在当前部件新建草稿，替换原来的所有帧。重要作品请先保存工程。")
                  )
                    return;
                  edit({ ...fresh(size, slot, look), author: doc.author, reference, plain });
                  select(1);
                }}
              >
                新建
              </button>
            </div>
            <div className="switch">
              <button aria-pressed={size === 32} onClick={() => change(32, slot)}>
                Q 版 · 32
              </button>
              <button aria-pressed={size === 64} onClick={() => change(64, slot)}>
                LPC · 64
              </button>
            </div>
            <label className="line">
              部件
              <select
                aria-label="部件"
                value={slot}
                onChange={(e) => change(size, e.target.value as Slot)}
              >
                {available(size).map((k) => (
                  <option value={k} key={k}>
                    {slots[k]}
                  </option>
                ))}
              </select>
            </label>
            <small>每个部件独立保存草稿</small>
          </section>
          <section>
            <div className="line">
              <h2>
                <UserRound />
                参考人偶
              </h2>
              <i className="space" />
              {!reference && (
                <button
                  className="small"
                  aria-pressed={!!plain}
                  onClick={() => edit({ plain: !plain })}
                >
                  基础素体
                </button>
              )}
            </div>
            {reference ? (
              <button onClick={() => edit({ reference: undefined })}>
                <RotateCcw />
                恢复内置人偶
              </button>
            ) : lpc ? (
              <label className="line">
                体型
                <select
                  aria-label="体型"
                  value={lpc.body}
                  onChange={(e) => edit({ look: recipe({ ...lpc, body: e.target.value }) })}
                >
                  <option value="male">体型 A</option>
                  <option value="female">体型 B</option>
                </select>
              </label>
            ) : (
              <label className="line">
                预设
                <select
                  aria-label="预设"
                  value={preset}
                  onChange={(e) => edit({ look: miniRecipe(miniPresets[Number(e.target.value)]) })}
                >
                  {preset < 0 && <option value={-1}>工坊角色</option>}
                  {miniPresets.map((_, i) => (
                    <option value={i} key={i}>
                      人偶 {i + 1}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="line">
              不透明度
              <input
                aria-label="参考不透明度"
                type="range"
                min={0}
                max={100}
                value={opacity}
                onChange={(e) => setOpacity(+e.target.value)}
              />
              <small>{opacity}%</small>
            </label>
            <button className="outline" onClick={() => bottom.current?.click()}>
              <ImagePlus />
              {reference ? "更换自定义底图" : "自定义底图"}
            </button>
          </section>
          <Colors doc={doc} color={color} choose={pick} dye={dye} setDye={setDye} />
        </aside>
        <article>
          <div className="line heading">
            <button
              className="tablet"
              title="上一帧"
              onClick={() => select(frames[(frames.indexOf(id) + 12) % 13])}
            >
              <ChevronLeft />
            </button>
            <h2>{slots[slot]}</h2>
            <span>/</span>
            <strong>{label(id)}</strong>
            <button
              className="tablet"
              title="下一帧"
              onClick={() => select(frames[(frames.indexOf(id) + 1) % 13])}
            >
              <ChevronRight />
            </button>
            <i className="space" />
            <button
              className="tablet pen-mode"
              aria-pressed={penOnly}
              title="开启后手指只移动画布，需使用触控笔绘制"
              onClick={() => {
                lock(!penOnly);
                notify(
                  penOnly
                    ? "手指或触控笔都可绘制"
                    : "仅触控笔落笔，手指拖动画布。再点一次恢复手绘。",
                );
              }}
            >
              <PenTool />
              仅用笔
            </button>
            <small>
              {size * 3} × {size * 5} px
            </small>
          </div>
          <Editor
            key={size}
            penOnly={penOnly}
            size={size}
            id={id}
            tile={tiles[id]}
            color={color}
            tool={tool}
            setTool={setTool}
            reference={model}
            layer={layer}
            opacity={opacity}
            onStroke={(f) => {
              working.current = f;
              show(f);
            }}
            onFinish={finish}
            pick={pick}
            undo={undo}
            redo={redo}
          />
          <div className="line actions">
            <button className="tablet" aria-pressed={adjust} onClick={() => adjusting(!adjust)}>
              <Move />
              微调
            </button>
            {adjust && (
              <div className="tablet arrows">
                {(
                  [
                    [-1, 0, ArrowLeft, "左"],
                    [0, -1, ArrowUp, "上"],
                    [0, 1, ArrowDown, "下"],
                    [1, 0, ArrowRight, "右"],
                  ] as const
                ).map(([dx, dy, Icon, name]) => (
                  <button
                    key={name}
                    aria-label={`向${name}移动一像素`}
                    onClick={() => {
                      const next = nudge(tiles[id], size, dx, dy);
                      if (next) replace(next);
                      else notify("素材已碰到画框边缘");
                    }}
                  >
                    <Icon />
                  </button>
                ))}
              </div>
            )}
            <button
              title="复制当前帧的素材层"
              onClick={() => {
                copy(tiles[id]);
                notify(`已复制${label(id)}`);
              }}
            >
              <Copy />
              复制帧
            </button>
            <button
              disabled={clipboard?.length !== tiles[id].length}
              onClick={() => replace(clipboard!)}
            >
              <ClipboardPaste />
              粘贴
            </button>
            <button onClick={() => replace(mirror(tiles[id], size))}>
              <FlipHorizontal2 />
              镜像
            </button>
            <button title="把当前侧面的三帧镜像到另一侧" disabled={!side} onClick={reflect}>
              <ArrowRightLeft />
              {side ? (id < 6 ? "左转右" : "右转左") : "镜像方向"}
            </button>
            <i className="space" />
            <button
              disabled={!hasInk(tiles[id])}
              title="清空当前帧"
              onClick={() => replace(blank(size))}
            >
              <Trash2 />
              <span>清空帧</span>
            </button>
          </div>
        </article>
        <Preview
          doc={live}
          image={image}
          id={id}
          select={select}
          done={done}
          solo={solo || slot === "whole"}
          toggle={() => setSolo(!solo)}
        />
      </main>
      {message && (
        <div role="status" className="notice">
          {message}
        </div>
      )}
      {modal && (
        <Modal title={modal} close={() => open(undefined)}>
          {modal === "绘制模板" ? (
            <Templates doc={doc} reference={model} />
          ) : modal === "导出素材" ? (
            <Delivery doc={doc} id={id} edit={edit} />
          ) : (
            <Help />
          )}
        </Modal>
      )}
    </>
  );
}
createRoot(document.getElementById("root")!).render(<Studio />);
