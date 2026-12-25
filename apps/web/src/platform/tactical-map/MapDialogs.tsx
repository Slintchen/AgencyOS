import { SyncPanel } from "../sync/SyncPanel";
import { walkSteps } from "./events/tree";
import { useContext, useEffect, useState, useRef, type ReactNode } from "react";
import {
  Download,
  Upload,
  X,
  DoorOpen,
  Maximize2,
  Trash2,
  Check,
  Search,
  ImagePlus,
} from "lucide-react";
import {
  at,
  inside,
  same,
  maxSide,
  portalKinds,
  surfaces,
  sheetStride,
  type Scene,
  type Portal,
  type Point,
} from "./model";
import { destination, world, resizeScene } from "./editor";
import { type Sheet } from "./sheets";
import { activeRoom, type Project } from "./scenes";
import { rawTile } from "./transform";
import { getSheet, actorOf } from "./library";
import { terrainSlot } from "./terrain";
import { compose, isCustomSprite } from "./costume";
import { backgroundBlob, readBackground } from "./background";
import { MapSession } from "./mapSession";
import { draw, type Art } from "./draw";
import portraits from "./pawns.png";
import walls from "./inn-walls.png";
import {
  parseMap,
  parseStudioMap,
  downloadMap,
  exportMap,
  installMap,
  removedSheet,
} from "./projectFile";

export function Dialog({
  title,
  children,
  close,
  wide = false,
  busy = false,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
  wide?: boolean;
  busy?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current!.showModal();
  }, []);
  return (
    <dialog
      className={"tm-editor-dialog" + (wide ? " wide" : "")}
      aria-label={title}
      ref={ref}
      onCancel={(e) => {
        if (busy) e.preventDefault();
      }}
      onClose={close}
    >
      <div className="tm-row">
        <h2>{title}</h2>
        <button title="关闭" disabled={busy} onClick={close}>
          <X />
        </button>
      </div>
      {children}
    </dialog>
  );
}
export type Workspace = { project: Project; sheets: Sheet[] };
export function Files({
  project,
  sheets,
  close,
  install,
  unreadable,
}: Workspace & { close: () => void; install: (data: Workspace) => void; unreadable: boolean }) {
  const session = useContext(MapSession);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [data, prepare] = useState<Awaited<ReturnType<typeof parseMap>>>();
  const input = useRef<HTMLInputElement>(null);
  async function run(fn: () => Promise<void>) {
    setError("");
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : "无法处理工程");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog title="地图工程" busy={busy} close={close}>
      <h3>
        {project.rooms.length} 个场景 · {sheets.slice(1).filter((s) => !s.removed).length}{" "}
        张自定义图集
      </h3>
      <p>
        工程包含地图、棋子、隐藏信息、传送点、底图、自定义图集、事件蓝图和变量初值。请只交给可信任的主持，并确认可以分享所用素材。试跑进度和撤销记录不会导出。
      </p>
      {project.book && (
        <p>
          共 {project.book.events.length} 个事件、{project.book.variables.length}{" "}
          个自定义变量。发布桌内地图不会同步事件与变量。
        </p>
      )}
      <button
        className="tm-primary"
        disabled={busy}
        onClick={() => run(() => downloadMap(project, sheets, session?.readBlob ?? backgroundBlob))}
      >
        <Download />
        导出完整工程
      </button>
      {!session && new URLSearchParams(location.search).get("demo") !== "events" && (
        <a
          className="tm-example"
          href="/tactical-map.html?demo=events"
          target="_blank"
          rel="noreferrer"
        >
          打开事件示例 · 长廊、牢房与案发现场 ↗
        </a>
      )}
      {!session && (
        <a
          className="tm-example"
          href={
            new URLSearchParams(location.search).has("demo")
              ? "/tactical-map.html"
              : "/tactical-map.html?demo"
          }
          target="_blank"
          rel="noreferrer"
        >
          {new URLSearchParams(location.search).has("demo")
            ? "打开我的本地草稿 ↗"
            : "打开三场景示例 · 独立保存 ↗"}
        </a>
      )}
      <button disabled={busy || unreadable} onClick={() => input.current?.click()}>
        <Upload />
        导入工程文件
      </button>
      <input
        style={{ display: "none" }}
        aria-label="工程文件"
        type="file"
        accept=".json,application/json"
        ref={input}
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) {
            prepare(undefined);
            void run(async () => prepare(await (session ? parseStudioMap(f) : parseMap(f))));
          }
        }}
      />
      {!session && (
        <details>
          <summary>云同步 · 地图工程</summary>
          <SyncPanel
            kind="map"
            disabled={busy || unreadable}
            read={async () => (await exportMap(project, sheets)).text()}
            restore={async (text) => {
              prepare(undefined);
              prepare(
                await parseMap(
                  new File([text], "backup.agency-map.json", { type: "application/json" }),
                ),
              );
            }}
          />
        </details>
      )}
      {busy && <p>正在处理图片和地图数据…</p>}
      {error && <p role="alert">{error}</p>}
      {data && (
        <>
          <h3>即将导入 · {data.project.rooms.length} 个场景</h3>
          <p>{data.project.rooms.map((r) => r.history.scene.name).join("、")}</p>
          <p>
            包含 {data.project.book?.events.length ?? 0} 个事件、
            {data.project.book?.variables.length ?? 0}{" "}
            个自定义变量。会替换当前工程和自定义图集。请先导出需要保留的内容。
          </p>
          <button
            className="tm-danger"
            disabled={busy}
            onClick={() =>
              run(async () => {
                if (session) session.replace(data.images);
                else await installMap(data);
                install(data);
                close();
              })
            }
          >
            确认替换当前工程
          </button>
        </>
      )}
    </Dialog>
  );
}
async function image(url: string) {
  const im = new Image();
  im.src = url;
  await im.decode();
  return im;
}
export function Thumbnail({
  map,
  sheets,
  select,
  marker,
}: {
  map: Scene;
  sheets: Sheet[];
  select?: (p: Point) => void;
  marker?: Point;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const readImage = useContext(MapSession)?.readBackground ?? readBackground;
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    setFailed(false);
    async function render() {
      const ids = new Set<number>();
      for (const k of surfaces)
        for (const id of map[k]) if (id) ids.add(Math.floor((rawTile(id) - 1) / sheetStride));
      const art: Art = { sheets: new Map(), actors: new Map(), portraits: await image(portraits) };
      if (ids.has(0) || ids.has(terrainSlot)) art.innWalls = await image(walls);
      await Promise.all(
        [...ids].map(async (id) => {
          const sheet = getSheet(sheets, id);
          if (sheet) art.sheets.set(id, { ...sheet, image: await image(sheet.url) });
        }),
      );
      await Promise.all(
        map.pawns.map(async (p) => {
          if (!p.sprite) return;
          // Without its art a pawn is a classic token, here as on the board.
          const url = isCustomSprite(p.sprite)
            ? await compose(p.sprite).catch(() => undefined)
            : actorOf(p.sprite)?.url;
          if (url) art.actors.set(p.sprite, await image(url));
        }),
      );
      const backdrop = map.background ? await readImage(map.background.id) : undefined;
      if (!active) return;
      const canvas = ref.current!,
        ratio = Math.min(2, window.devicePixelRatio),
        cell = Math.max(1, Math.floor((select ? 560 : 320) / Math.max(map.width, map.height)));
      canvas.width = Math.round(cell * map.width * ratio);
      canvas.height = Math.round(cell * map.height * ratio);
      draw(
        canvas,
        map,
        art,
        { x: 0, y: 0, cell },
        {
          grid: !!select,
          blocked: !!select,
          free: false,
          continuous: false,
          pawns: true,
          cursor: marker ?? null,
          selected: "",
          ghost: null,
          path: [],
          label: "",
          backdrop,
        },
      );
    }
    void render().catch(() => {
      if (active) setFailed(true);
    });
    return () => {
      active = false;
    };
  }, [map, sheets, marker, select, readImage]);
  return (
    <div className={select ? "tm-thumb pick" : "tm-thumb"}>
      {failed && <small>预览图加载失败</small>}
      <canvas
        ref={ref}
        aria-label={map.name + "缩略图"}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          const p = {
            x: Math.floor(((e.clientX - r.left) * map.width) / r.width),
            y: Math.floor(((e.clientY - r.top) * map.height) / r.height),
          };
          if (inside(map, p)) select?.(p);
        }}
      />
    </div>
  );
}
export function Gallery({
  project,
  sheets,
  close,
  go,
  editing,
}: Workspace & { close: () => void; go: (id: string) => void; editing: boolean }) {
  const [filter, setFilter] = useState("");
  return (
    <Dialog title="场景导航" close={close} wide>
      <div className="tm-row">
        <Search />
        <input
          placeholder="搜索场景名称"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
      </div>
      <div className="tm-gallery">
        {project.rooms
          .filter((r) => r.history.scene.name.includes(filter.trim()))
          .map((r) => {
            const m = editing ? r.history.scene : (r.run ?? r.history.scene);
            return (
              <button
                key={r.id}
                aria-pressed={project.active === r.id}
                onClick={() => {
                  go(r.id);
                  close();
                }}
              >
                <Thumbnail map={m} sheets={sheets} />
                <strong>{m.name}</strong>
                <small>
                  {m.width} × {m.height} 格 · {m.pawns.length} 枚棋子 · {m.portals?.length ?? 0}{" "}
                  个入口
                </small>
              </button>
            );
          })}
      </div>
    </Dialog>
  );
}
export function Resize({
  project,
  close,
  commit,
}: {
  project: Project;
  close: () => void;
  commit: (m: Scene) => void;
}) {
  const m = activeRoom(project).history.scene;
  const [width, setWidth] = useState(m.width),
    [height, setHeight] = useState(m.height),
    [anchor, setAnchor] = useState(4);
  const valid = [width, height].every((n) => Number.isInteger(n) && n > 0 && n <= maxSide);
  const next = valid ? resizeScene(m, width, height, anchor) : null;
  const crop = width < m.width || height < m.height;
  const lost =
    next &&
    project.rooms.some((r) =>
      r.history.scene.portals?.some(
        (p) => p.target === project.active && !inside(next, destination(next, p.to)),
      ),
    );
  return (
    <Dialog title="调整画布" close={close}>
      <div className="tm-row">
        <label>
          宽度（格）
          <input
            aria-label="画布宽度"
            type="number"
            min={1}
            max={maxSide}
            value={width || ""}
            onChange={(e) => setWidth(+e.target.value)}
          />
        </label>
        <label>
          高度（格）
          <input
            aria-label="画布高度"
            type="number"
            min={1}
            max={maxSide}
            value={height || ""}
            onChange={(e) => setHeight(+e.target.value)}
          />
        </label>
      </div>
      <div className="tm-row">
        <div className="tm-anchor">
          {["左上", "上", "右上", "左", "中心", "右", "左下", "下", "右下"].map((name, i) => (
            <button
              key={name}
              title={"固定" + name}
              aria-pressed={anchor === i}
              onClick={() => setAnchor(i)}
            >
              {["↖", "↑", "↗", "←", "•", "→", "↙", "↓", "↘"][i]}
            </button>
          ))}
        </div>
        <p>
          选择原地图的固定位置。
          <br />
          {m.width} × {m.height} → {width} × {height}
          <br />
          每边最多 {maxSide} 格，底图保持原比例。
        </p>
      </div>
      {!valid ? (
        <p role="alert">每边可设为 1 至 {maxSide} 格。</p>
      ) : lost ? (
        <p role="alert">裁剪会移除其他场景的传送落点，请先修改传送点。</p>
      ) : crop && next ? (
        <p role="alert">
          将裁去边界外所有图层内容，包括 {m.pawns.length - next.pawns.length} 枚棋子和{" "}
          {(m.portals?.length ?? 0) - next.portals.length} 个入口。可撤销。
        </p>
      ) : null}
      <button
        className="tm-primary"
        disabled={!next || !!lost || (m.width === width && m.height === height)}
        onClick={() => {
          if (next) commit(next);
          close();
        }}
      >
        <Maximize2 />
        {crop ? "确认裁剪画布" : "应用画布尺寸"}
      </button>
    </Dialog>
  );
}
export function PortalForm({
  project,
  sheets,
  source,
  close,
  commit,
}: Workspace & { source: Point; close: () => void; commit: (m: Scene) => void }) {
  const m = activeRoom(project).history.scene;
  const old = m.portals?.find((p) => same(p, source));
  const [kind, setKind] = useState<Portal["kind"]>(old?.kind ?? "door"),
    [name, setName] = useState(old?.name ?? "");
  const [target, setTarget] = useState(
    old?.target ?? project.rooms.find((r) => r.id !== project.active)?.id ?? project.active,
  );
  const room = project.rooms.find((r) => r.id === target)!;
  const dest = room.history.scene;
  const [pos, setPos] = useState<Point | undefined>(old ? destination(dest, old.to) : undefined);
  const list = (m.portals ?? []).filter((p) => p !== old);
  const entranceBlocked = !activeRoom(project).free && !!m.blocked[at(m, source)];
  const valid = pos && inside(dest, pos) && (!dest.blocked[at(dest, pos)] || room.free);
  return (
    <Dialog title={`传送设置 · ${source.x}, ${source.y}`} close={close}>
      <div className="tm-segment">
        {(Object.keys(portalKinds) as Portal["kind"][]).map((k) => (
          <button key={k} aria-pressed={kind === k} onClick={() => setKind(k)}>
            {portalKinds[k]}
          </button>
        ))}
      </div>
      <input
        aria-label="入口名称"
        value={name}
        maxLength={30}
        placeholder="入口名称（选填）"
        onChange={(e) => setName(e.target.value)}
      />
      <label>
        前往场景
        <select
          aria-label="前往场景"
          value={target}
          onChange={(e) => {
            setTarget(e.target.value);
            setPos(undefined);
          }}
        >
          {project.rooms.map((r) => (
            <option key={r.id} value={r.id}>
              {r.history.scene.name}
            </option>
          ))}
        </select>
      </label>
      <p>
        点缩略图指定落点 · {pos ? `${pos.x}, ${pos.y}` : "尚未选择"}{" "}
        {pos && !valid ? "· 请避开阻挡格" : ""}
      </p>
      {entranceBlocked && <p role="alert">入口在阻挡格上，请先清除该格阻挡。</p>}
      <Thumbnail map={dest} sheets={sheets} marker={pos} select={setPos} />
      <div className="tm-row">
        {old && (
          <button
            className="tm-danger"
            onClick={() => {
              commit({ ...m, portals: list });
              close();
            }}
          >
            <Trash2 />
            移除入口
          </button>
        )}
        <button
          className="tm-primary"
          disabled={!valid || entranceBlocked}
          onClick={() => {
            if (pos)
              commit({
                ...m,
                portals: [
                  ...list,
                  {
                    x: source.x,
                    y: source.y,
                    name: name.trim() || portalKinds[kind],
                    kind,
                    target,
                    to: world(dest, pos),
                  },
                ],
              });
            close();
          }}
        >
          <DoorOpen />
          保存传送点
        </button>
      </div>
    </Dialog>
  );
}
export function Assets({
  project,
  sheets,
  close,
  apply,
  pick,
  history = [],
}: Workspace & {
  close: () => void;
  apply: (s: Sheet[]) => void;
  pick: (id: number) => void;
  history?: NonNullable<Project["book"]>[];
}) {
  const [q, search] = useState(""),
    [category, filter] = useState("");
  const custom = sheets
    .map((s, id) => ({ ...s, id, category: s.category || "未分类" }))
    .filter((s) => s.id && !s.removed);
  const used = new Set<number>();
  for (const book of new Set([project.book, ...history]))
    for (const event of book?.events ?? [])
      for (const step of walkSteps(event.steps))
        if (step.kind === "tactical_action" && step.action.op === "cell" && step.action.tile)
          used.add(Math.floor((rawTile(step.action.tile) - 1) / sheetStride));
  for (const r of project.rooms)
    for (const m of [...r.history.past, r.history.scene, ...r.history.future])
      for (const k of surfaces)
        for (const id of m[k]) if (id) used.add(Math.floor((rawTile(id) - 1) / sheetStride));
  return (
    <Dialog title="自定义素材库" close={close} wide>
      <p>在「图块集 → 导入 PNG」添加素材。正在使用或撤销历史中引用的图集不能移除。</p>
      <div className="tm-row">
        <input placeholder="搜索图集" value={q} onChange={(e) => search(e.target.value)} />
        <select aria-label="筛选分类" value={category} onChange={(e) => filter(e.target.value)}>
          <option value="">全部分类</option>
          {[...new Set(custom.map((s) => s.category))].map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
      </div>
      {!custom.length && <p>还没有自定义图集。</p>}
      {custom
        .filter(
          (s) =>
            (!category || s.category === category) &&
            s.name.toLowerCase().includes(q.toLowerCase()),
        )
        .map((s) => (
          <form
            className="tm-asset"
            key={s.id}
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              apply(
                sheets.map((v, i) =>
                  i === s.id
                    ? {
                        ...v,
                        name: String(f.get("title")).trim() || s.name,
                        category: String(f.get("category")).trim() || "未分类",
                      }
                    : v,
                ),
              );
              filter("");
              search("");
            }}
          >
            <button
              type="button"
              title="使用图集"
              onClick={() => {
                pick(s.id);
                close();
              }}
            >
              <img src={s.url} alt={s.name} />
            </button>
            <label>
              图集名称
              <input name="title" required maxLength={60} defaultValue={s.name} />
            </label>
            <label>
              分类
              <input name="category" maxLength={24} defaultValue={s.category} />
            </label>
            <button>
              <Check />
              保存
            </button>
            <button
              type="button"
              disabled={used.has(s.id)}
              title="移除图集"
              onClick={() => {
                if (confirm("移除这张图集？"))
                  apply(sheets.map((v, i) => (i === s.id ? removedSheet : v)));
              }}
            >
              <Trash2 />
            </button>
          </form>
        ))}
      <button onClick={close}>
        <ImagePlus />
        返回图块集
      </button>
    </Dialog>
  );
}
