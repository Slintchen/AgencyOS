import { useEffect, useEffectEvent, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Ban,
  DoorOpen,
  Blocks,
  Workflow,
  Braces,
  CloudSun,
  Sun,
  MapPin,
  PackageOpen,
  Copy,
  Pencil,
  Trash2,
  Eye,
  EyeOff,
  LockKeyhole,
  LockKeyholeOpen,
  LampDesk,
  SquareStack,
  FilePlus2,
  ImagePlus,
  Grid2X2,
  Layers3,
  Map,
  Users,
  X,
} from "lucide-react";
import Board, { type Tool } from "./Board";
import { MapImport } from "./MapImport";
import { investigationSheets } from "./investigation";
import { removeBackground } from "./background";
import { MapSession, type memoryBackgrounds } from "./mapSession";
import { Palette, Roster } from "./Panels";
import { oldInn } from "./inn";
import { activeRoom, addRoom, updateRoom, type Room } from "./scenes";
import { loadDraft, saveDraft } from "./sheets";
import {
  emptyScene,
  controllable,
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
import { placeSpawn, sceneSpawnColors } from "./spawnGroups";
import { brokenLanding } from "./editor";
import { orientation, rawTile } from "./transform";
import { Files, Assets, Resize, PortalForm, Gallery, type Workspace } from "./MapDialogs";
import "./preview.css";
import "./editor.css";
import { StudioShell } from "./events/shell";
import { EventList, bindArea, bindPawn } from "./events/map";
import { useEditor } from "./events/useEditor";
import { useRehearsal } from "./events/rehearsal";
import { deleteActiveRoom, record, startJournal, stepHistory } from "./events/history";
import { EventDialogs, ExpandGraph, WorkArea } from "./events/Dock";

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
 * workspace's theme. Only an explicit Studio session replaces browser persistence.
 */
export function MapEditor({
  embedded = false,
  session,
}: {
  embedded?: boolean;
  session?: {
    initial: Workspace;
    busy: boolean;
    backgrounds: ReturnType<typeof memoryBackgrounds>;
    actions: (design: Workspace) => ReactNode;
  };
}) {
  const [initial] = useState<ReturnType<typeof loadDraft>>(() =>
    session ? session.initial : loadDraft(),
  );
  function persist(...args: Parameters<typeof saveDraft>) {
    return !!session || (!initial.unreadable && saveDraft(...args));
  }
  const [modal, open] = useState<"files" | "assets" | "resize" | "gallery">();
  const [channel, channelSet] = useState<
    "" | "opaque" | "secrets" | "lights" | "spawns" | "weather" | "events"
  >(() =>
    initial.project.book?.events.some((e) => e.home === initial.project.active) ? "events" : "",
  );
  const [lampRange, setLampRange] = useState(6),
    [spawnGroup, setSpawnGroup] = useState("入口"),
    [spawnColorsFor] = useState(sceneSpawnColors);
  const [source, portal] = useState<Point>();
  const [notice, notify] = useState("");
  const [epoch, refresh] = useState(0);
  useEffect(() => {
    if (notice) {
      const t = setTimeout(() => notify(""), 3200);
      return () => clearTimeout(t);
    }
  }, [notice]);
  const [journal, setJournal] = useState(() => startJournal(initial.project));
  const [sheets, setSheets] = useState(initial.sheets);
  const [saved, setSaved] = useState(true);
  const [mode, setMode] = useState<Mode>("edit");
  const [layer, setLayer] = useState<Layer | "pawns">("ground");
  const [tool, setTool] = useState<Tool>("brush");
  const [stamp, setStamp] = useState(single(1));
  const [smart, setSmart] = useState(true);
  const [selected, select] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const mapImport = useRef<HTMLDialogElement>(null);
  const manage = useRef<HTMLDialogElement>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const editing = mode === "edit";
  const eventLayer = editing && channel === "events";
  const rehearsal = useRehearsal({
    project: journal.project,
    mode,
    selected,
    notify,
    locate(selection) {
      const event = journal.project.book?.events.find((item) => item.id === selection.eventId);
      if (!event || !confirm("结束本次试跑并返回编辑定位？试跑中的变化不会保存。")) return;
      changeMode("edit");
      setJournal((prev) => ({ ...prev, project: { ...prev.project, active: event.home } }));
      channelSet("events");
      setTool("brush");
      studio.focus(selection, true);
    },
  });
  const project = editing ? journal.project : rehearsal.project;
  const { id: roomId, history, run, free, hidden, locked } = activeRoom(project);
  const draft = history.scene;
  const studio = useEditor({
    project,
    sheets,
    mode,
    active: eventLayer,
    notify,
    go,
    commit: (book) => setJournal((prev) => record(prev, book)),
    activate: () => {
      channelSet("events");
      setTool("brush");
      select("");
    },
  });
  const { editor, pickRoom } = studio;
  function patchRoom(patch: Partial<Room>) {
    setJournal((prev) => ({
      ...prev,
      project: updateRoom(prev.project, roomId, (r) => ({ ...r, ...patch })),
    }));
  }
  const spawnColors = useMemo(
    () => spawnColorsFor(roomId, draft.spawns, spawnGroup),
    [spawnColorsFor, roomId, draft.spawns, spawnGroup],
  );
  const spawnView = useMemo(
    () =>
      editing && channel === "spawns"
        ? { focus: spawnGroup || "入口", colors: spawnColors }
        : undefined,
    [editing, channel, spawnGroup, spawnColors],
  );
  const map = useMemo(() => {
    if (pickRoom) return pickRoom.history.scene;
    if (editing && channel === "opaque")
      return { ...draft, blocked: draft.opaque ?? wallMask(draft) };
    return visibleScene(editing ? draft : (run ?? draft), mode);
  }, [channel, editing, draft, run, mode, pickRoom]);
  function edit(next: Scene | "undo" | "redo") {
    if (!editing) return;
    const changed = typeof next === "string" ? stepHistory(journal, next) : record(journal, next);
    if (changed === journal) return;
    const bad = brokenLanding(changed.project);
    if (bad) return notify(`此操作会使「${bad}」的落点失效，请先调整传送点`);
    setJournal(changed);
    if (typeof next === "string") {
      studio.cancel();
      select("");
      if (changed.project.active !== roomId) region.cancel();
    }
  }
  function commit(next: Scene) {
    if (editing && channel === "opaque") edit({ ...draft, opaque: next.blocked });
    else if (editing) edit(next);
    else if (!rehearsal.locked) rehearsal.commit(next);
  }
  const region = useRegion(
    activeRoom(project),
    layer,
    tool,
    setTool,
    edit,
    notify,
    editing && !eventLayer,
  );
  function changeMode(next: Mode) {
    if (next === mode) return;
    if (editing && editor.issues.length) {
      studio.open("issues");
      return;
    }
    notify("");
    studio.cancel();
    studio.inspect(false);
    region.cancel();
    select("");
    setMode(next);
    setTool(next === "edit" && (channel || layer !== "pawns") ? "brush" : "move");
  }
  const defaultPawn = !editing ? map.pawns.find((p) => controllable(p, "player"))?.id : undefined;
  useEffect(() => {
    if (mode !== "edit") select(defaultPawn ?? "");
  }, [mode, roomId, defaultPawn]);
  useEffect(() => {
    if (!session) setSaved(!initial.unreadable && saveDraft(journal.project, sheets));
  }, [initial.unreadable, journal.project, sheets, session]);
  // The board can clear the selected pawn synchronously on Escape. Keep the same
  // listener through that render so the first keypress also leaves rehearsal.
  const shortcuts = useEffectEvent((e: KeyboardEvent) => {
    if (e.defaultPrevented || e.isComposing || document.querySelector("dialog[open]")) return;
    const target = e.target instanceof Element ? e.target : null;
    if (target && target !== document.body && !target.closest(".tm-studio")) return;
    if (e.key === "F5" && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      changeMode("host");
      return;
    }
    if (target?.closest("input,dialog,select,textarea,[contenteditable=true]")) return;
    if (e.key === "Escape") {
      if (!editing) changeMode("edit");
      else if (eventLayer) studio.cancel();
    } else if (editing && (e.ctrlKey || e.metaKey) && ["z", "y"].includes(e.key.toLowerCase())) {
      e.preventDefault();
      edit(e.shiftKey || e.key.toLowerCase() === "y" ? "redo" : "undo");
    } else if (
      editing &&
      studio.shown &&
      !e.ctrlKey &&
      !e.metaKey &&
      !e.altKey &&
      e.key.toLowerCase() === "a"
    ) {
      e.preventDefault();
      studio.addStep();
    }
  });
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => shortcuts(e);
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
  function go(id: string) {
    if (editing) {
      studio.reset();
      setJournal((prev) => ({ ...prev, project: { ...prev.project, active: id } }));
    } else rehearsal.go(id);
    select("");
    region.cancel();
    setTool(editing && (channel || layer !== "pawns") ? "brush" : "move");
  }
  const entry = map.portals?.find((p) => map.pawns.some((q) => q.id === selected && same(p, q)));
  function switchLayer(name: keyof typeof layers) {
    studio.cancel();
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
    studio.reset();
    studio.show(false);
    setStamp(single(1));
    switchLayer("ground");
    setConfirmDelete(false);
    manage.current?.close();
    dialog.current?.close();
  }
  function create(scene: Scene, freeMode = false) {
    const id = crypto.randomUUID();
    // Import from host view is an explicit edit. Base it on the draft, never on the run.
    const next = updateRoom(addRoom(journal.project, scene, id), id, (r) => ({
      ...r,
      free: freeMode,
    }));
    if (scene.background && !persist(next, sheets)) throw Error("地图无法保存");
    if (!editing) changeMode("edit");
    setJournal((prev) => ({ ...prev, project: next }));
    resetTools();
    if (scene.background) switchLayer("pawns");
  }
  function deleteRoom() {
    const changed = deleteActiveRoom(journal);
    if (changed === journal) {
      manage.current?.close();
      notify("此场景仍被事件或变量引用，请先移除关联。");
      return;
    }
    const next = changed.project;
    const id = draft.background?.id;
    if (!persist(next, sheets)) {
      setSaved(false);
      return;
    }
    setJournal(changed);
    region.clear();
    if (id && !next.rooms.some((r) => r.history.scene.background?.id === id))
      void (session?.backgrounds.removeBackground ?? removeBackground)(id).catch(() => {});
    resetTools();
  }
  const pawns = mode !== "player" && (
    <>
      <div className="tm-segment">
        {[false, true].map((v) => (
          <button
            key={String(v)}
            aria-pressed={free === v}
            disabled={!editing && rehearsal.locked}
            onClick={() => (editing ? patchRoom({ free: v }) : rehearsal.setFree(v))}
          >
            {v ? "自由摆放" : "按格移动"}
          </button>
        ))}
      </div>
      {editing && selected && map.pawns.some((p) => p.id === selected) && (
        <button className="ev-bind" data-close-rail onClick={() => bindPawn(editor, selected)}>
          <Workflow />
          绑定交互事件
        </button>
      )}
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
    </>
  );
  // Only the launcher belongs in the responsive rail. The open dialog and its
  // calibration must survive a switch between the drawer and the desktop rail.
  const importButton = (
    <button
      type="button"
      className="tm-link"
      data-close-rail
      onClick={() => mapImport.current?.showModal()}
    >
      <ImagePlus />
      导入整图
    </button>
  );
  const sidebar =
    mode === "player" ? null : mode === "host" ? (
      <>
        {rehearsal.panel}
        {entry && (
          <button
            className="tm-primary"
            disabled={rehearsal.locked}
            onClick={() => rehearsal.portal(selected)}
          >
            <DoorOpen />
            通过{entry.name}
          </button>
        )}
        <details className="ev-run-options" open={!project.book?.events.length}>
          <summary>棋子与移动方式</summary>
          {pawns}
        </details>
        <div className="tm-row tm-map-actions">
          {importButton}
          <small>导入将结束试跑并返回编辑</small>
        </div>
      </>
    ) : (
      <>
        <div className="tm-row tm-map-actions">
          {importButton}
          <button className="tm-link" onClick={() => dialog.current?.showModal()}>
            <FilePlus2 />
            新建地图
          </button>
        </div>
        <div className="tm-row">
          <h3>编辑图层</h3>
          {!studio.shown && (
            <button className="tm-link" onClick={editor.variables} title="变量编辑">
              <Braces />
              变量
            </button>
          )}
          {draft.background && (
            <small>
              {draft.background.width} × {draft.background.height} px
            </small>
          )}
        </div>
        {!channel && layer !== "blocked" && layer !== "pawns" && (
          <div className="tm-layer-flags">
            <button aria-pressed={smart} title="根据图块选择图层" onClick={() => setSmart(!smart)}>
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
                data-close-rail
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
              ["opaque", "遮挡视线", EyeOff],
              ["lights", "光源", Sun],
              ["secrets", "隐藏物件", PackageOpen],
              ["spawns", "集结点", MapPin],
              ["weather", "环境演出", CloudSun],
            ] as const
          ).map(([v, n, Icon]) => (
            <button
              key={v}
              data-close-rail
              aria-pressed={channel === v}
              onClick={() => {
                switchLayer("blocked");
                channelSet(v);
                // Start on a group this scene already has, not an empty one.
                const first = draft.spawns?.[0]?.group;
                if (v === "spawns" && first && !draft.spawns?.some((p) => p.group === spawnGroup))
                  setSpawnGroup(first);
              }}
            >
              <Icon />
              {n}
            </button>
          ))}
          <button data-close-rail aria-pressed={eventLayer} onClick={editor.enter}>
            <Workflow />
            事件
          </button>
        </div>
        <hr />
        {channel === "events" ? (
          <EventList editor={editor} />
        ) : channel ? (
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
        ) : tool === "select" ? (
          <>
            {region.box && !region.pending && (
              <button
                className="ev-bind"
                data-close-rail
                onClick={() => region.box && bindArea(editor, region.box)}
              >
                <Workflow />
                将选区绑定为事件
              </button>
            )}
            {region.panel}
          </>
        ) : tool === "portal" ? (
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
        ) : layer === "pawns" ? (
          pawns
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
              if (!persist(project, next))
                throw new Error("本机空间不足，未添加图集。请尝试更小的图片。");
              setSheets(next);
              choose(single(sheets.length * sheetStride + 1));
            }}
          />
        )}
      </>
    );
  const board = (
    <Board
      key={`${pickRoom?.id ?? roomId}-${epoch}-${mode === "player"}`}
      region={editing && !eventLayer ? region : undefined}
      portal={editing && !eventLayer ? portal : undefined}
      events={
        mode === "player"
          ? undefined
          : pickRoom
            ? { ...editor, project: { ...project, active: pickRoom.id } }
            : editor
      }
      eventLayer={eventLayer}
      lockMovement={!editing && rehearsal.locked}
      eventToolbar={
        <>
          {!editing && rehearsal.toolbar}
          {(editing || (mode === "host" && !!studio.scenes.length)) && (
            <ExpandGraph studio={studio} />
          )}
        </>
      }
      eventOverlay={editing ? undefined : rehearsal.overlay}
      {...{ map, mode, stamp, sheets, tool, free, selected, select, commit }}
      layer={eventLayer ? "pawns" : layer}
      setTool={(v) => {
        if (v === "select" || v === "portal") {
          studio.cancel();
          channelSet("");
        }
        setTool(v);
      }}
      utility={
        editing && channel && channel !== "opaque" && !eventLayer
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
      hidden={editing && !pickRoom ? hidden : undefined}
      spawnView={spawnView}
      readOnly={
        editing &&
        !eventLayer &&
        layer !== "blocked" &&
        layer !== "pawns" &&
        !!(hidden[layer] || locked[layer])
      }
      pick={(id) => {
        const byCell =
          !stamp.whole && investigationSheets.has(Math.floor((stamp.tile - 1) / sheetStride));
        setStamp(byCell ? { ...single(rawTile(id)), op: orientation(id) } : objectStamp(id));
        setTool("brush");
      }}
    />
  );
  const dialogs = mode !== "player" && (
    <>
      <MapImport dialogRef={mapImport} create={create} />
      {editing && <EventDialogs studio={studio} />}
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
            setSheets(data.sheets);
            setJournal(startJournal(data.project));
            refresh((n) => n + 1);
            region.clear();
            resetTools();
            if (data.project.book?.events.some((e) => e.home === data.project.active))
              editor.enter();
            notify("工程已导入");
            if (session) return;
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
          history={[...journal.past, ...journal.future].flatMap((entry) =>
            [entry.before, entry.after].filter((v) => v !== undefined),
          )}
          close={() => open(undefined)}
          pick={(id) => choose(single(id * sheetStride + 1))}
          apply={(next) => {
            if (!persist(project, next)) {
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
    </>
  );
  return (
    <MapSession.Provider value={session?.backgrounds ?? null}>
      {session?.actions({ project: journal.project, sheets })}
      <StudioShell
        busy={session?.busy}
        {...{ embedded, mode, changeMode, project, saved, open, go, sidebar, dialogs }}
        unreadable={initial.unreadable}
        canUndo={!!journal.past.length}
        canRedo={!!journal.future.length}
        undo={() => edit("undo")}
        redo={() => edit("redo")}
        manage={() => {
          setConfirmDelete(false);
          manage.current?.showModal();
        }}
      >
        <WorkArea studio={studio} mode={mode} trace={rehearsal.trace}>
          {board}
        </WorkArea>
      </StudioShell>
    </MapSession.Provider>
  );
}
