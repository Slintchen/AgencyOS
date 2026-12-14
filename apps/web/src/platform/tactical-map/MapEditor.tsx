import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Ban,
  FolderOpen,
  GalleryHorizontalEnd,
  Maximize2,
  DoorOpen,
  Blocks,
  Check,
  Copy,
  Pencil,
  Trash2,
  Settings2,
  Crown,
  Eye,
  EyeOff,
  LockKeyhole,
  LockKeyholeOpen,
  LampDesk,
  SquareStack,
  FilePlus2,
  Grid2X2,
  Layers3,
  Map,
  PencilRuler,
  Redo2,
  RotateCcw,
  Undo2,
  Users,
  X,
} from "lucide-react";
import Board, { type Tool } from "./Board";
import { MapImport } from "./MapImport";
import { investigationSheets } from "./investigation";
import { removeBackground } from "./background";
import { Credits, Palette, Roster } from "./Panels";
import { oldInn } from "./inn";
import { activeRoom, addRoom, editRoom, removeCurrent, updateRoom, type Room } from "./scenes";
import { loadDraft, saveDraft } from "./sheets";
import {
  emptyScene,
  wallMask,
  at,
  same,
  type Point,
  maxSide,
  objectStamp,
  sheetStride,
  single,
  visibleScene,
  recommendedLayer,
  type Layer,
  type Mode,
  type Scene,
  type Stamp,
} from "./model";
import { useRegion } from "./Region";
import { SpawnPanel } from "./SpawnPanel";
import { placeSpawn, spawnColorBook, spawnGroups } from "./spawnGroups";
import { travel, brokenLanding } from "./editor";
import { orientation, rawTile } from "./transform";
import { Files, Assets, Resize, PortalForm, Gallery } from "./MapDialogs";
import "./preview.css";
import "./editor.css";

const modes = {
  edit: [PencilRuler, "编辑地图"],
  host: [Crown, "主持试跑"],
  player: [Eye, "玩家预览"],
} as const;
const layers = {
  ground: [Grid2X2, "地面"],
  rugs: [SquareStack, "铺饰"],
  objects: [Blocks, "物件"],
  props: [LampDesk, "摆件"],
  blocked: [Ban, "阻挡"],
  pawns: [Users, "棋子"],
} as const;
/**
 * The map editor: draw scenes, rehearse as host or player, and keep the project in this browser.
 * `embedded` is the workspace page (/workspace/map-editor): it fills the page and takes the
 * workspace's theme; the standalone page (/tactical-map.html) keeps the dark editor.
 */
export function MapEditor({ embedded = false }: { embedded?: boolean }) {
  const Root = embedded ? "section" : "main";
  const [initial] = useState(loadDraft);
  const [modal, open] = useState<"files" | "assets" | "resize" | "gallery">();
  const [channel, channelSet] = useState<
    "" | "opaque" | "secrets" | "lights" | "spawns" | "weather"
  >("");
  const [lampRange, setLampRange] = useState(6),
    [spawnGroup, setSpawnGroup] = useState("入口"),
    [spawnColorsFor] = useState(spawnColorBook);
  const [source, portal] = useState<Point>();
  const [notice, notify] = useState("");
  const [epoch, refresh] = useState(0);
  useEffect(() => {
    if (notice) {
      const t = setTimeout(() => notify(""), 3200);
      return () => clearTimeout(t);
    }
  }, [notice]);
  const [linked, setLinked] = useState(false);
  const [project, setProject] = useState(initial.project);
  const { id: roomId, history, run, free, hidden, locked } = activeRoom(project);
  function patchRoom(patch: Partial<Room>) {
    setProject((prev) => updateRoom(prev, roomId, (r) => ({ ...r, ...patch })));
  }
  function setRun(run: Scene | null) {
    patchRoom({ run });
  }
  const [sheets, setSheets] = useState(initial.sheets);
  const [saved, setSaved] = useState(true);
  const [mode, setMode] = useState<Mode>("edit");
  const [layer, setLayer] = useState<Layer | "pawns">("ground");
  const [tool, setTool] = useState<Tool>("brush");
  const [stamp, setStamp] = useState(single(1));
  const [smart, setSmart] = useState(true);
  const [selected, select] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const manage = useRef<HTMLDialogElement>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const editing = mode === "edit";
  const draft = history.scene;
  const spawnColors = useMemo(
    () => spawnColorsFor(spawnGroups(draft.spawns, spawnGroup).map((g) => g.name)),
    [spawnColorsFor, draft.spawns, spawnGroup],
  );
  const spawnView = useMemo(
    () =>
      editing && channel === "spawns"
        ? { focus: spawnGroup || "入口", colors: spawnColors }
        : undefined,
    [editing, channel, spawnGroup, spawnColors],
  );
  const map = useMemo(() => {
    if (editing && channel === "opaque")
      return { ...draft, blocked: draft.opaque ?? wallMask(draft) };
    return visibleScene(editing ? draft : (run ?? draft), mode);
  }, [channel, editing, draft, run, mode]);
  const edit = useCallback(
    (next: Scene | "undo" | "redo") => {
      const changed = editRoom(project, roomId, next);
      const bad = brokenLanding(changed);
      if (bad) {
        notify(`此操作会使「${bad}」的落点失效，请先调整传送点`);
        return;
      }
      setProject(
        linked ? { ...changed, rooms: changed.rooms.map((r) => ({ ...r, run: null })) } : changed,
      );
      setLinked(false);
      if (typeof next === "string") select("");
    },
    [roomId, linked, project],
  );
  function commit(next: Scene) {
    if (editing && channel === "opaque") edit({ ...draft, opaque: next.blocked });
    else if (editing) edit(next);
    else if (mode === "host") setRun(next);
    else {
      // This is the host's local rehearsal. Preserve private markers outside the player view.
      const base = run ?? draft;
      setRun({ ...base, pawns: base.pawns.map((p) => next.pawns.find((v) => v.id === p.id) ?? p) });
    }
  }
  useEffect(() => {
    if (mode === "edit") setSaved(!initial.unreadable && saveDraft(project, sheets));
  }, [mode, initial.unreadable, project, sheets]);
  useEffect(() => {
    function shortcuts(e: KeyboardEvent) {
      if (
        !editing ||
        document.querySelector("dialog[open]") ||
        (e.target instanceof HTMLElement && e.target.closest("input,dialog,select"))
      )
        return;
      if ((e.ctrlKey || e.metaKey) && ["z", "y"].includes(e.key.toLowerCase())) {
        e.preventDefault();
        edit(e.shiftKey || e.key.toLowerCase() === "y" ? "redo" : "undo");
      }
    }
    window.addEventListener("keydown", shortcuts);
    return () => window.removeEventListener("keydown", shortcuts);
  }, [editing, edit]);
  const region = useRegion(activeRoom(project), layer, tool, setTool, edit, notify, editing);
  function go(id: string) {
    setProject((prev) => ({ ...prev, active: id }));
    select("");
    region.cancel();
    setTool(editing && layer !== "pawns" ? "brush" : "move");
  }
  const entry = map.portals?.find((p) => map.pawns.some((q) => q.id === selected && same(p, q)));
  function switchLayer(name: keyof typeof layers) {
    channelSet("");
    setLayer(name);
    setTool(name === "pawns" ? "move" : "brush");
    select("");
  }
  function choose(next: Stamp) {
    const target =
      smart &&
      (next.width * next.height === 1 || next.tile > sheetStride) &&
      recommendedLayer(next.tile);
    if (target) setLayer(target);
    setStamp(next);
    setTool("brush");
  }
  function resetTools() {
    setStamp(single(1));
    switchLayer("ground");
    setConfirmDelete(false);
    manage.current?.close();
    dialog.current?.close();
  }
  function create(scene: Scene, freeMode = false) {
    const id = crypto.randomUUID();
    const next = updateRoom(addRoom(project, scene, id), id, (r) => ({ ...r, free: freeMode }));
    if (scene.background && (initial.unreadable || !saveDraft(next, sheets)))
      throw Error("地图无法保存");
    setProject(next);
    resetTools();
    if (scene.background || !editing) switchLayer("pawns");
  }
  function deleteRoom() {
    const next = removeCurrent(project);
    const id = draft.background?.id;
    if (initial.unreadable || !saveDraft(next, sheets)) {
      setSaved(false);
      return;
    }
    setProject(next);
    region.clear();
    if (id && !next.rooms.some((r) => r.history.scene.background?.id === id))
      void removeBackground(id).catch(() => {});
    resetTools();
  }
  return (
    <Root className={embedded ? "tm tm-embedded tm-themed" : "tm"} aria-label="地图编辑器">
      <header>
        <div className="tm-brand">
          <Layers3 />
          <strong>战棋地图</strong>
          {editing && (
            <button className="tm-link" title="地图工程" onClick={() => open("files")}>
              <FolderOpen />
              工程
            </button>
          )}
          <Credits />
        </div>
        {mode === "player" ? (
          <strong className="tm-scene-name">{map.name}</strong>
        ) : (
          <select
            className="tm-scene"
            aria-label="切换场景"
            value={roomId}
            onChange={(e) => {
              go(e.target.value);
            }}
          >
            {project.rooms.map((r, i) => (
              <option key={r.id} value={r.id}>
                {i + 1} · {r.history.scene.name}
              </option>
            ))}
          </select>
        )}
        {mode !== "player" && (
          <button title="场景导航" aria-label="场景导航" onClick={() => open("gallery")}>
            <GalleryHorizontalEnd />
            <span className="tm-tool-name">场景导航</span>
          </button>
        )}
        {editing ? (
          <>
            <button title="调整画布" aria-label="调整画布" onClick={() => open("resize")}>
              <Maximize2 />
              <span className="tm-tool-name">画布</span>
            </button>
            <button
              title="管理场景"
              aria-label="管理场景"
              onClick={() => {
                setConfirmDelete(false);
                manage.current?.showModal();
              }}
            >
              <Settings2 />
            </button>
            <button
              title="撤销 (Ctrl + Z)"
              disabled={!history.past.length}
              onClick={() => edit("undo")}
            >
              <Undo2 />
            </button>
            <button
              title="重做 (Ctrl + Y)"
              disabled={!history.future.length}
              onClick={() => edit("redo")}
            >
              <Redo2 />
            </button>
            <span className="tm-save" role="status">
              {saved ? (
                <>
                  <Check />
                  {new URLSearchParams(location.search).has("demo") ? "示例独立保存" : "本机已保存"}
                </>
              ) : (
                <strong role="alert">
                  {initial.unreadable ? "原草稿无法读取，未覆盖" : "保存失败 · 请检查浏览器空间"}
                </strong>
              )}
            </span>
          </>
        ) : (
          <span className="tm-save">试跑不会更改草稿</span>
        )}
        <div className="tm-grow" />
        <nav>
          {(Object.keys(modes) as Mode[]).map((id) => {
            const [Icon, name] = modes[id];
            return (
              <button
                key={id}
                aria-pressed={mode === id}
                onClick={() => {
                  setMode(id);
                  channelSet("");
                  select("");
                  setTool(id === "edit" && layer !== "pawns" ? "brush" : "move");
                }}
              >
                <Icon />
                {name}
              </button>
            );
          })}
        </nav>
      </header>
      <aside>
        {mode !== "player" && (
          <div className="tm-row tm-map-actions">
            <MapImport create={create} />
            {editing && (
              <button className="tm-link" onClick={() => dialog.current?.showModal()}>
                <FilePlus2 />
                新建地图
              </button>
            )}
          </div>
        )}
        {editing ? (
          <>
            <div className="tm-row">
              <h3>编辑图层</h3>
              {map.background && (
                <small>
                  {map.background.width} × {map.background.height} px
                </small>
              )}
            </div>
            {layer !== "blocked" && layer !== "pawns" && (
              <div className="tm-layer-flags">
                <button
                  aria-pressed={smart}
                  title="根据图块选择图层"
                  onClick={() => setSmart(!smart)}
                >
                  <Layers3 />
                  自动分层
                </button>
                <button
                  aria-pressed={!!hidden[layer]}
                  aria-label="隐藏当前图层"
                  title={hidden[layer] ? "显示当前图层" : "隐藏当前图层"}
                  onClick={() => patchRoom({ hidden: { ...hidden, [layer]: !hidden[layer] } })}
                >
                  {hidden[layer] ? <EyeOff /> : <Eye />}
                </button>
                <button
                  aria-pressed={!!locked[layer]}
                  aria-label="锁定当前图层"
                  title={locked[layer] ? "解锁当前图层" : "锁定当前图层"}
                  onClick={() => patchRoom({ locked: { ...locked, [layer]: !locked[layer] } })}
                >
                  {locked[layer] ? <LockKeyhole /> : <LockKeyholeOpen />}
                </button>
              </div>
            )}
            <div className="tm-layers">
              {(Object.keys(layers) as (keyof typeof layers)[]).map((id) => {
                const [Icon, name] = layers[id];
                return (
                  <button
                    key={id}
                    aria-pressed={!channel && layer === id}
                    onClick={() => switchLayer(id)}
                  >
                    {id !== "pawns" && id !== "blocked" && hidden[id] ? (
                      <EyeOff />
                    ) : id !== "pawns" && id !== "blocked" && locked[id] ? (
                      <LockKeyhole />
                    ) : (
                      <Icon />
                    )}
                    {name}
                  </button>
                );
              })}
            </div>
            <div className="tm-layers tm-aux">
              {(
                [
                  ["opaque", "遮挡视线"],
                  ["lights", "光源"],
                  ["secrets", "隐藏物件"],
                  ["spawns", "集结点"],
                  ["weather", "环境演出"],
                ] as const
              ).map(([v, n]) => (
                <button
                  key={v}
                  aria-pressed={channel === v}
                  onClick={() => {
                    switchLayer("blocked");
                    channelSet(v);
                    // Start on a group this scene already has, not an empty one.
                    const first = draft.spawns?.[0]?.group;
                    if (
                      v === "spawns" &&
                      first &&
                      !draft.spawns?.some((p) => p.group === spawnGroup)
                    )
                      setSpawnGroup(first);
                  }}
                >
                  {n}
                </button>
              ))}
            </div>
          </>
        ) : (
          <>
            <div className="tm-row">
              <h3>移动方式</h3>
              {mode === "host" && (
                <button
                  className="tm-link"
                  onClick={() => {
                    setLinked(false);
                    setProject((prev) => ({
                      ...prev,
                      rooms: prev.rooms.map((r) => ({ ...r, run: null })),
                    }));
                    select("");
                  }}
                >
                  <RotateCcw />
                  重置试跑
                </button>
              )}
            </div>
          </>
        )}
        {(!editing || layer === "pawns") && (
          <>
            <div className="tm-segment">
              {[false, true].map((v) => (
                <button
                  key={String(v)}
                  aria-pressed={free === v}
                  disabled={mode === "player"}
                  onClick={() => patchRoom({ free: v })}
                >
                  {v ? "自由摆放" : "按格移动"}
                </button>
              ))}
            </div>
          </>
        )}
        <hr />
        {mode === "host" && entry && (
          <button
            className="tm-primary"
            onClick={() => {
              try {
                const next = travel(project, entry, selected);
                setLinked(true);
                setProject(next.project);
                select(next.id);
                notify("已抵达 " + activeRoom(next.project).history.scene.name);
              } catch (e) {
                notify((e as Error).message);
              }
            }}
          >
            <DoorOpen />
            通过{entry.name}
          </button>
        )}
        {editing && channel ? (
          <div className="tm-selection">
            {channel === "opaque" ? (
              <>
                <h3>视线遮挡</h3>
                <p>红色格子阻断视线，不改变通行。未手动绘制时自动识别内置墙壁。</p>
                <button onClick={() => edit({ ...draft, opaque: undefined })}>
                  恢复墙壁自动遮挡
                </button>
              </>
            ) : channel === "lights" ? (
              <>
                <h3>固定光源 · {draft.lights?.length ?? 0} / 64</h3>
                <label>
                  半径 {lampRange} 格
                  <input
                    style={{ width: "100%" }}
                    type="range"
                    min={1}
                    max={64}
                    value={lampRange}
                    onChange={(e) => setLampRange(+e.target.value)}
                  />
                </label>
              </>
            ) : channel === "spawns" ? (
              <SpawnPanel
                spawns={draft.spawns}
                colors={spawnColors}
                current={spawnGroup}
                setCurrent={setSpawnGroup}
                change={(spawns) => edit({ ...draft, spawns })}
                notify={notify}
              />
            ) : channel === "secrets" ? (
              <>
                <h3>隐藏物件 · {draft.secrets?.length ?? 0}</h3>
                <p>紫色格子的物件和摆件需由主持揭示，玩家预览中不可见。</p>
              </>
            ) : (
              <>
                <label>
                  天气
                  <select
                    value={draft.weather ?? "clear"}
                    onChange={(e) => edit({ ...draft, weather: e.target.value })}
                  >
                    {Object.entries({
                      clear: "晴朗",
                      snow: "雪",
                      rain: "雨",
                      fog: "雾",
                      storm: "雷雨",
                      dust: "飘尘",
                      leaves: "落叶",
                    }).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  揭示物件时
                  <select
                    value={draft.effect ?? "none"}
                    onChange={(e) => edit({ ...draft, effect: e.target.value })}
                  >
                    {Object.entries({
                      none: "无",
                      flash: "闪光",
                      thunder: "雷声与闪光",
                      shake: "震动",
                      door: "门声",
                      steps: "脚步声",
                      glass: "玻璃声",
                      fade: "渐暗",
                    }).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                </label>
              </>
            )}
            {channel !== "weather" && channel !== "spawns" && <small>左键放置 · 右键移除</small>}
          </div>
        ) : editing && tool === "select" ? (
          region.panel
        ) : editing && tool === "portal" ? (
          <div className="tm-selection">
            <h3>场景入口 · {map.portals?.length ?? 0}</h3>
            <p>
              点击地图放置入口，再点缩略图指定出口。双向通行需在对面也放置入口。主持试跑时，将棋子移到入口并点击「通过」。
            </p>
            {map.portals?.map((p) => (
              <button key={p.x + "," + p.y} onClick={() => portal(p)}>
                {p.name} · {p.x}, {p.y} →{" "}
                {project.rooms.find((r) => r.id === p.target)?.history.scene.name}
              </button>
            ))}
          </div>
        ) : !editing || layer === "pawns" ? (
          <Roster
            free={free}
            map={map}
            selected={selected}
            select={(id) => {
              select(id);
              setTool("move");
            }}
            mode={mode}
            commit={commit}
          />
        ) : layer === "blocked" ? (
          <>
            <h3>通行设置</h3>
            <p>
              红色格子会阻止按格移动。用画笔或矩形标记障碍，用橡皮恢复通行。改动不会影响地面或物件。
            </p>
            <small>已标记 {map.blocked.filter(Boolean).length} 个阻挡格</small>
          </>
        ) : (
          <Palette
            transform={(s) => {
              setStamp(s);
              setTool("brush");
            }}
            manage={() => open("assets")}
            sheets={sheets}
            stamp={stamp}
            choose={choose}
            add={(s) => {
              const duplicate = sheets.findIndex((t) => t.size === s.size && t.url === s.url);
              if (duplicate >= 0) {
                choose(single(duplicate * sheetStride + 1));
                return;
              }
              const next = [...sheets, s];
              if (initial.unreadable || !saveDraft(project, next))
                throw new Error("本机空间不足，未添加图集。请尝试更小的图片。");
              setSheets(next);
              choose(single(sheets.length * sheetStride + 1));
            }}
          />
        )}
      </aside>
      <Board
        key={`${roomId}-${epoch}`}
        region={region}
        portal={portal}
        {...{ map, mode, layer, stamp, sheets, tool, free, selected, select, commit }}
        setTool={(v) => {
          if (v === "select" || v === "portal") channelSet("");
          setTool(v);
        }}
        utility={
          editing && channel && channel !== "opaque"
            ? (p, remove) => {
                if (channel === "lights") {
                  const lights = (draft.lights ?? []).filter((l) => !same(l, p));
                  if (!remove) {
                    if (lights.length >= 64) return notify("光源已达上限");
                    lights.push({ ...p, range: lampRange, on: true, angle: 360, facing: 0 });
                  }
                  edit({ ...draft, lights });
                }
                if (channel === "spawns") {
                  const spawns = placeSpawn(draft.spawns, p, spawnGroup || "入口", remove);
                  if (!spawns) return;
                  if (spawns.length > 128) return notify("集结点已达上限");
                  edit({ ...draft, spawns });
                }
                if (channel === "secrets") {
                  const i = at(draft, p);
                  const secrets = (draft.secrets ?? []).filter((n) => n !== i);
                  if (!remove) secrets.push(i);
                  edit({ ...draft, secrets });
                }
              }
            : undefined
        }
        hidden={editing ? hidden : undefined}
        spawnView={spawnView}
        readOnly={
          editing && layer !== "blocked" && layer !== "pawns" && !!(hidden[layer] || locked[layer])
        }
        pick={(id) => {
          const byCell =
            !stamp.whole && investigationSheets.has(Math.floor((stamp.tile - 1) / sheetStride));
          setStamp(byCell ? { ...single(rawTile(id)), op: orientation(id) } : objectStamp(id));
          setTool("brush");
        }}
      />
      {notice && (
        <div className="tm-notice" role="status">
          {notice}
        </div>
      )}
      {modal === "files" && (
        <Files
          {...{ project, sheets }}
          close={() => open(undefined)}
          unreadable={!!initial.unreadable}
          install={(data) => {
            setLinked(false);
            setSheets(data.sheets);
            setProject(data.project);
            refresh((n) => n + 1);
            region.clear();
            resetTools();
            notify("工程已导入");
            const ids = new Set(project.rooms.map((r) => r.history.scene.background?.id));
            for (const id of ids) if (id) void removeBackground(id).catch(() => {});
          }}
        />
      )}
      {modal === "gallery" && (
        <Gallery {...{ project, sheets, editing, go }} close={() => open(undefined)} />
      )}
      {modal === "resize" && (
        <Resize project={project} close={() => open(undefined)} commit={edit} />
      )}
      {source && (
        <PortalForm
          {...{ source, sheets, project }}
          commit={edit}
          close={() => portal(undefined)}
        />
      )}
      {modal === "assets" && (
        <Assets
          {...{ project, sheets }}
          close={() => open(undefined)}
          pick={(id) => choose(single(id * sheetStride + 1))}
          apply={(next) => {
            if (initial.unreadable || !saveDraft(project, next)) {
              notify("无法保存，原图集已保留");
              return;
            }
            if (next[Math.floor((stamp.tile - 1) / sheetStride)]?.removed) choose(single(1));
            setSheets(next);
            region.clear();
            notify("素材库已更新");
          }}
        />
      )}
      {editing && (
        <dialog ref={manage} aria-label="管理场景">
          <form
            key={roomId + draft.name}
            onSubmit={(e) => {
              e.preventDefault();
              const name = String(new FormData(e.currentTarget).get("title")).trim();
              if (!name) return;
              if (name !== draft.name) edit({ ...draft, name });
              manage.current?.close();
            }}
          >
            <div className="tm-row">
              <h2>管理场景</h2>
              <button type="button" title="关闭" onClick={() => manage.current?.close()}>
                <X />
              </button>
            </div>
            <label>
              场景名称
              <input name="title" maxLength={20} defaultValue={draft.name} required />
            </label>
            <div className="tm-row">
              <button
                type="button"
                onClick={() => {
                  try {
                    create(structuredClone(draft), free);
                  } catch {
                    setSaved(false);
                    manage.current?.close();
                  }
                }}
              >
                <Copy />
                复制场景
              </button>
              <button className="tm-primary">
                <Pencil />
                重命名
              </button>
            </div>
            {confirmDelete ? (
              <div className="tm-row">
                <button type="button" onClick={() => setConfirmDelete(false)}>
                  取消
                </button>
                <button type="button" className="tm-danger" onClick={deleteRoom}>
                  <Trash2 />
                  确认永久删除及关联入口
                </button>
              </div>
            ) : (
              <button
                className="tm-danger"
                type="button"
                disabled={project.rooms.length === 1}
                onClick={() => setConfirmDelete(true)}
              >
                <Trash2 />
                删除当前场景
              </button>
            )}
          </form>
        </dialog>
      )}
      {editing && (
        <dialog ref={dialog} aria-label="新建地图">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const data = new FormData(e.currentTarget);
              create(
                emptyScene(
                  String(data.get("name")).trim() || "空白地图",
                  Number(data.get("width")),
                  Number(data.get("height")),
                ),
              );
            }}
          >
            <div className="tm-row">
              <h2>新建地图</h2>
              <button type="button" title="关闭" onClick={() => dialog.current?.close()}>
                <X />
              </button>
            </div>
            <label>
              地图名称
              <input name="name" maxLength={20} defaultValue="空白地图" required />
            </label>
            <small>
              画布上限 {maxSide} × {maxSide} 格
            </small>
            <div className="tm-row">
              {["width", "height"].map((key, i) => (
                <label key={key}>
                  {i === 0 ? "宽度" : "高度"}（格）
                  <input
                    type="number"
                    name={key}
                    min={4}
                    max={maxSide}
                    defaultValue={i === 0 ? 25 : 14}
                    required
                  />
                </label>
              ))}
            </div>
            <div className="tm-row">
              <button type="button" onClick={() => create(oldInn())}>
                <Map />
                载入旧旅馆
              </button>
              <button className="tm-primary">
                <FilePlus2 />
                创建空白地图
              </button>
            </div>
          </form>
        </dialog>
      )}
    </Root>
  );
}
