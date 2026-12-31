import {
  useContext,
  useState,
  useRef,
  useEffect,
  useLayoutEffect,
  useMemo,
  type PointerEvent,
} from "react";
import { createPortal } from "react-dom";
import {
  X,
  Move,
  Layers,
  Map as MapIcon,
  Settings2,
  PanelsTopLeft,
  ExternalLink,
  Pin,
  Maximize2,
  Minimize2,
  MapPinned,
  ChevronRight,
  RotateCw,
  Upload,
} from "lucide-react";
import type { TacticalTable, MapRequest } from "./presentation";
import { useAuth } from "../../Auth";
import { isCurrentSession } from "../../api";
import { usePlatform } from "../PlatformProvider";
import { studioLaunch } from "../versions";
import { TableNightContext, TableTextureContext, usePlatformTheme } from "../theme";
import { BoardActions } from "../encounter/turn";
import { tacticalPresentation } from "./presentation";
import Board, { type Tool } from "./Board";
import { sample } from "./sheets";
import { saveTableCustomSheet } from "../troupe/api";
import { type Project } from "./scenes";
import { type Point, type Scene, pawnPosition, single } from "./model";
import { demo } from "./demo";
import { fetchProtocol } from "../api";
import { publication } from "./publication";
import { parseMap } from "./projectFile";
import { useGame, type LiveScene, type Send } from "./live";
import { onPhone } from "./screen";
import { Design } from "./Design";
import { Weather } from "./Weather";
import { Settings } from "./Settings";
import { Dialog } from "./MapDialogs";
import { SpawnChoice } from "./SpawnPanel";
import { sceneSpawnColors } from "./spawnGroups";
import { ContextMenu } from "./ContextMenu";
import { cellMenu, cellProps, cellState, type CellField } from "./menu";
import { MapChat } from "./MapChat";
import { Cutscene } from "./cutscene";
import { InstallDialog } from "./install";
import { transferDestination } from "./install/follow";
import { CardReview, PieceBox } from "./pieces";
import { encounterGrid, pieceDrag, pieceEdition, placement } from "./pieces/placement";
import type { RoomChat } from "./chat";
import "./preview.css";
import "./editor.css";
import "./live.css";
import "./troupe.css";
import "./phone.css";
import "./pieces/pieces.css";

const sheets = [sample],
  stamp = single(1);
const moods = [
  ["!", "惊讶"],
  ["?", "疑惑"],
  ["spiral", "眩晕"],
  ["skull", "骷髅"],
  ["heart", "爱心"],
  ["sleep", "睡觉"],
  ["anger", "生气"],
  ["sweat", "紧张"],
  ["music", "愉快"],
  ["dots", "无语"],
  ["", "清除"],
];
const weatherNames = {
  clear: "晴朗",
  rain: "雨",
  snow: "雪",
  fog: "雾",
  storm: "雷雨",
  dust: "飘尘",
  leaves: "落叶",
};
const effects = {
  none: "无",
  flash: "闪光",
  thunder: "雷声与闪光",
  shake: "震动",
  fade: "渐暗",
  door: "门声",
  steps: "脚步声",
  glass: "玻璃声",
};
type Mode = "closed" | "drawer" | "float" | "window";
type Props = {
  table: TacticalTable;
  me: string;
  mode: Mode;
  /** Whether the drawer fills the window, and the screen of a phone. */
  full: boolean;
  toggleFull: () => void;
  request?: MapRequest;
  change: (m: Mode) => void;
  board?: () => void;
  /** The room's chat, for the box on the map; a room without one has no box. */
  chat?: RoomChat;
};
export default function TacticalRoom({
  table,
  me,
  mode,
  full,
  toggleFull,
  request,
  change,
  board,
  chat,
}: Props) {
  const { theme } = usePlatformTheme();
  const textures = useContext(TableTextureContext);
  const night = useContext(TableNightContext);
  const { user, sessionGen } = useAuth();
  const { hasCapability, moduleById } = usePlatform();
  const rules = moduleById(table.module);
  const { name, bind, pixel } = tacticalPresentation(table.module);
  const investigation = table.module === "coc7";
  const hostName = investigation ? "守密人" : "主持";
  const { view, restoring, error, busy, send, read, receive, setError } = useGame(
    table.id,
    mode !== "closed",
  );
  const host = table.access.host,
    live = table.status === "active",
    ended = table.status === "ended";
  const dndGrid = encounterGrid(table, rules);
  const edition =
    user?.id === me && isCurrentSession(sessionGen)
      ? pieceEdition(table, rules, hasCapability)
      : undefined;
  const [pieces] = useState(pieceDrag);
  const pieceScope = JSON.stringify([table.id, me, sessionGen, host, table.module, edition]);
  const events = rules?.tables.features?.tacticalMap && hasCapability("tables.tactical-events-v1");
  const canInstall =
    host && table.status === "recruiting" && events && hasCapability("tables.tactical-setup-v1");
  const studio =
    rules?.id === table.module &&
    hasCapability("tables.scenario-resources-v1") &&
    !!studioLaunch(rules, hasCapability);
  const [installing, setInstalling] = useState(false);
  const [installed, setInstalled] = useState<number>();
  const [reducedMotion, setReducedMotion] = useState(() => {
    try {
      return localStorage.getItem("agencyos:tactical-reduced-motion") === "true";
    } catch {
      return false;
    }
  });
  const [sceneId, go] = useState(""),
    [selected, select] = useState(""),
    [design, designing] = useState(""),
    [settings, configure] = useState(false);
  const [dest, deploy] = useState(""),
    [tool, setTool] = useState<Tool>("move"),
    // The cell settings dialog, and the field to start in.
    [cellAt, inspect] = useState<{ p: Point; field?: CellField }>(),
    [menu, openMenu] = useState<{ p: Point; at: Point }>(),
    [markers, annotate] = useState(false),
    [start, from] = useState<Point>(),
    [kind, markKind] = useState("pin"),
    [note, write] = useState(""),
    [group, groupName] = useState("入口"),
    [transferring, setTransferring] = useState(false),
    [spawnColorsFor] = useState(sceneSpawnColors),
    [party, choose] = useState<string[]>([]);
  const [volume, adjust] = useState<number>(() => {
      try {
        const saved = localStorage.getItem("agencyos:tactical-volume");
        if (saved !== null) return Math.max(0, Math.min(1, Number(saved)));
      } catch {
        /* Use the module default in private browsing. */
      }
      return NaN;
    }),
    [popup, setPopup] = useState<Window | null>(null),
    [stage, setStage] = useState<HTMLElement | null>(null),
    [hide, collapse] = useState(false);
  const sideways = full && onPhone();
  const frame = useRef<HTMLDivElement>(null),
    input = useRef<HTMLInputElement>(null),
    drag = useRef<Point | null>(null);
  const followed = selected
    ? view?.scenes.find((s) => s.pawns.some((p) => p.id === selected))
    : undefined;
  const scene = followed ?? view?.scenes.find((s) => s.id === sceneId) ?? view?.scenes[0];
  const pawn = scene?.pawns.find((p) => p.id === selected);
  const dragScope = JSON.stringify([pieceScope, table.version, scene?.id, view?.version]);
  const tray = !!(edition && scene && view?.settings.enabled);
  const placing = tray && dest ? view?.cards.find((card) => card.id === dest) : undefined;
  const closed = mode === "closed";
  useLayoutEffect(() => {
    deploy("");
  }, [pieceScope, closed]);
  // After the NPC dialog closes, let the DM use the board's arrow keys without a pointer.
  useLayoutEffect(() => {
    if (placing?.id) stage?.querySelector("canvas")?.focus({ preventScroll: true });
  }, [placing?.id, stage]);
  // Selected pieces already carry the camera with them. With nothing selected, follow a party
  // leaving the current scene during a cutscene, but never override a manual scene change.
  const lastScene = useRef<LiveScene | undefined>(undefined);
  useLayoutEffect(() => {
    const previous = lastScene.current;
    lastScene.current = scene;
    if (!previous || previous.id !== scene?.id || !live || selected || !view?.movementLocked)
      return;
    const target = transferDestination(previous, view.scenes, host);
    if (target) go(target);
  }, [scene, view, host, live, selected]);
  // Only the host's view has rally points. Each scene's groups keep their colours while the room is open.
  const rallyScene = scene?.id,
    spawns = scene?.spawns;
  const spawnColors = useMemo(
    () => (rallyScene && spawns?.length ? spawnColorsFor(rallyScene, spawns) : undefined),
    [spawnColorsFor, rallyScene, spawns],
  );
  // The group picked last, if this scene has it, or else the scene's first group.
  const rally = spawns?.some((p) => p.group === group) ? group : spawns?.[0]?.group;
  // While 集体传送 is open the map picks out the group the pawns would land on.
  const focus = transferring && host && !ended ? rally : undefined;
  const spawnView = useMemo(
    () => spawnColors && { focus, colors: spawnColors },
    [spawnColors, focus],
  );
  useEffect(() => {
    if (request?.cardId) designing(request.cardId);
    else if (request?.owner) designing("player:" + request.owner);
    if (request?.settings) configure(true);
  }, [request]);
  useEffect(() => {
    void read();
  }, [read, table.status, table.version]);
  useEffect(() => {
    if (mode !== "window" && popup) {
      popup.close();
      setPopup(null);
    }
  }, [mode, popup]);
  useEffect(
    () => () => {
      popup?.close();
    },
    [popup],
  );
  useEffect(() => {
    if (scene?.id) go(scene.id);
    inspect(undefined);
    openMenu(undefined);
    from(undefined);
  }, [scene?.id]);
  // A phone's whole screen is for the map; the side panel waits behind its button.
  useLayoutEffect(() => collapse(sideways), [sideways]);
  function windowed() {
    const w = window.open("", "", "popup,width=1160,height=800");
    if (!w) {
      setError("浏览器未允许弹窗，可使用悬浮小窗");
      return;
    }
    w.document.title = `${table.title} · ${name}`;
    w.document.body.style.margin = "0";
    for (const node of document.querySelectorAll("style,link[rel=stylesheet]"))
      w.document.head.append(node.cloneNode(true));
    w.onpagehide = () => {
      setPopup(null);
      change("drawer");
    };
    setPopup(w);
    change("window");
  }
  function switchMode(m: Mode) {
    if (popup) popup.onpagehide = null;
    change(m);
  }
  function pulling(e: PointerEvent) {
    if (!drag.current || !frame.current) return;
    const f = frame.current;
    f.style.left =
      Math.min(Math.max(0, e.clientX - drag.current.x), Math.max(0, innerWidth - f.offsetWidth)) +
      "px";
    f.style.top =
      Math.min(Math.max(0, e.clientY - drag.current.y), Math.max(0, innerHeight - 56)) + "px";
  }
  function move(next: Scene) {
    if (!scene || ended) return;
    if (!host && view?.movementLocked) {
      setError("剧情演出进行中，暂时无法移动。");
      return;
    }
    const t = next.pawns.find((p, i) => p !== scene.pawns[i]);
    if (!t) return;
    const to = pawnPosition(t, !!view?.settings.free);
    void send({ op: "move", id: t.id, scene: scene.id, x: to.x, y: to.y });
  }
  function resetPlacement() {
    go("");
    select("");
    deploy("");
    annotate(false);
    from(undefined);
    choose([]);
    setTransferring(false);
    setTool("move");
    setError("");
  }
  async function publish(project: Project, assets?: Awaited<ReturnType<typeof parseMap>>) {
    if (
      (project.book?.events.length || project.book?.variables.length) &&
      !confirm(
        "此工程包含事件或变量。发布地图只会发送地图与棋子，不会安装事件、变量或试跑状态。仍要仅发布地图吗？",
      )
    )
      return;
    if (view?.scenes.length && !confirm("重新发布会替换当前地图、部署、标注和探索进度。继续？"))
      return;
    try {
      const scenes = await publication(project, assets);
      if (
        scenes.some((scene) => scene.pawns?.some((pawn) => pawn.sprite?.startsWith("pack1:"))) &&
        !(await fetchProtocol()).capabilities.includes("tables.pack-pawns-v1")
      )
        throw Error(
          "服务器尚不支持 AgencyOS-64px 棋子配方。请升级服务端或更换棋子外观后重新发布。",
        );
      if (await send({ op: "publish", scenes })) resetPlacement();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  function armPiece(id: string) {
    deploy(id);
    annotate(false);
    from(undefined);
    setTool("move");
  }
  async function place(id: string, p: Point) {
    if (!view || !scene || !host || ended || busy || !isCurrentSession(sessionGen)) return;
    const action = placement(view, scene, id, p);
    if (!action) {
      setError("未能核对角色卡或落点，请刷新后重新选择。");
      return;
    }
    if ((await send(action)) && isCurrentSession(sessionGen)) {
      select(id);
      deploy((current) => (current === id ? "" : current));
    }
  }
  function dropPiece(handle: string, p: Point) {
    const id = pieces.take(dragScope, handle);
    if (!id || !tray || busy || !isCurrentSession(sessionGen)) return;
    armPiece(id);
    void place(id, p);
  }
  function pick(p: Point) {
    if (!scene) return;
    if (dest) {
      void place(dest, p);
      return;
    }
    if (markers) {
      if (kind !== "pin" && !start) {
        from(p);
        return;
      }
      void send({
        op: "mark",
        scene: scene.id,
        kind,
        text: note,
        ...(start ?? p),
        to: start ? p : undefined,
      }).then((ok) => {
        if (ok) {
          annotate(false);
          write("");
          from(undefined);
        }
      });
      return;
    }
    inspect({ p });
  }
  // Beside the map and not in it: a draft outlives the map moving to another window or closing.
  const box = chat && <MapChat chat={chat} shown={scene?.id} stage={stage} />;
  if (mode === "closed")
    return (
      <>
        {null}
        {box}
      </>
    );
  const s = view?.settings;
  const actors = view?.scenes.flatMap((m) => m.pawns) ?? [];
  const failure = error && (
    <button
      className="tw-error"
      role="alert"
      onClick={() => {
        setError("");
        void read();
      }}
    >
      {pixel || investigation ? error.replaceAll("战棋", name) : error} ×
    </button>
  );
  const content = (
    <div
      ref={frame}
      className={`tm tw ${mode} ${full ? "fullscreen" : ""} ${pixel ? "tw-pixel" : investigation ? "tw-investigation" : ""}`}
      data-platform-theme={night ? "dark" : theme}
      data-night={night || undefined}
      data-textures={textures}
      aria-label={name}
      key={mode}
    >
      <div className="tw-top">
        <strong
          onPointerDown={(e) => {
            if (mode !== "float") return;
            const r = frame.current!.getBoundingClientRect();
            drag.current = { x: e.clientX - r.left, y: e.clientY - r.top };
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerMove={pulling}
          onLostPointerCapture={() => (drag.current = null)}
        >
          {mode === "float" ? <Move /> : pixel || investigation ? <MapIcon /> : <Layers />}
          {name}
        </strong>
        {scene && (
          <select
            aria-label={`${name}场景`}
            value={scene.id}
            onChange={(e) => {
              go(e.target.value);
              select("");
            }}
          >
            {view?.scenes.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        )}
        <div className="tm-grow" />
        {board && mode === "drawer" && (
          <button onClick={board} aria-label="线索板" title="线索板">
            <Pin />
            <span>线索板</span>
          </button>
        )}
        {host && !ended && (
          <button title={`${name}设置`} onClick={() => configure(true)}>
            <Settings2 />
          </button>
        )}
        {mode !== "window" && (
          <button
            title={mode === "float" ? "放回抽屉" : "悬浮小窗"}
            onClick={() => switchMode(mode === "float" ? "drawer" : "float")}
          >
            <PanelsTopLeft />
          </button>
        )}
        {mode !== "window" && (
          <button title="独立窗口" onClick={windowed}>
            <ExternalLink />
          </button>
        )}
        {mode === "drawer" && (
          <button title={full ? "退出全屏" : "切换全屏"} onClick={toggleFull}>
            {full ? <Minimize2 /> : <Maximize2 />}
          </button>
        )}
        <button title={`收起${name}`} onClick={() => switchMode("closed")}>
          <X />
        </button>
      </div>
      {!(view && s) && failure}
      {view && s ? (
        <>
          <div className="tw-body" data-hide={hide}>
            <div
              className="tw-stage"
              data-tip={!!(dest || markers) || undefined}
              ref={setStage}
              onKeyDown={(e) => {
                if (tray && dest && e.key === "Escape" && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  deploy("");
                }
              }}
            >
              {scene && s.enabled ? (
                <>
                  <Board
                    key={scene.id}
                    map={scene}
                    canvasLabel={`${name}地图画布`}
                    pixelTheme={pixel ? theme : undefined}
                    dndGrid={dndGrid}
                    onPieceDrop={tray && !busy ? dropPiece : undefined}
                    readOnly={ended}
                    lockMovement={!host && view.movementLocked}
                    restoring={restoring}
                    reducedMotion={reducedMotion}
                    mode={host ? "host" : "player"}
                    layer="pawns"
                    stamp={stamp}
                    sheets={sheets}
                    tool={tool}
                    free={s.free}
                    selected={selected}
                    select={select}
                    setTool={(next) => {
                      if (dndGrid) {
                        deploy("");
                        annotate(false);
                        from(undefined);
                      }
                      setTool(next);
                    }}
                    commit={move}
                    pick={() => {}}
                    inspect={host && !ended ? (p, at) => openMenu({ p, at }) : undefined}
                    annotate={!ended && (dest || markers) ? pick : undefined}
                    spawnView={spawnView}
                  />
                  <Weather
                    key={"fx" + scene.id}
                    scene={scene}
                    restoring={restoring}
                    reducedMotion={reducedMotion}
                    volume={Number.isFinite(volume) ? volume : (view.policy.volume ?? 0.35)}
                  />
                </>
              ) : (
                <div className="tw-empty">
                  <MapPinned />
                  <h2>
                    {!s.enabled
                      ? `本桌尚未启用${name}`
                      : host
                        ? "选择要发布的地图"
                        : !live
                          ? "等待开团"
                          : `等待${hostName}部署棋子`}
                  </h2>
                  <p>
                    {canInstall
                      ? "开团前可在侧栏发布地图与事件，为玩家卡分配角色位。仅发布地图时，请另行部署棋子。"
                      : host
                        ? "开团前确认视野与行动规则，发布地图后点击角色卡指定出生点。"
                        : `可先绑定棋子形象。开团后，${hostName}部署的角色会出现在这里。`}
                  </p>
                  {host && !ended && !live && (
                    <button className="tm-primary" onClick={() => configure(true)}>
                      {name}设置
                    </button>
                  )}
                </div>
              )}
              {live &&
                scene &&
                s.enabled &&
                dndGrid &&
                !dest &&
                !markers &&
                !view.movementLocked &&
                user?.id === me &&
                isCurrentSession(sessionGen) &&
                rules?.capabilities.includes(`${table.module}.encounter-v1`) &&
                rules.capabilities.includes(`${table.module}.turn-actions-v1`) && (
                  <BoardActions
                    key={`actions:${pieceScope}`}
                    path={`/${encodeURIComponent(table.module)}/tables/${encodeURIComponent(table.id)}/encounter`}
                    selected={pawn?.id ?? ""}
                    onSelect={select}
                    monsters={
                      host && rules.capabilities.includes(`${table.module}.monster-actions-v1`)
                    }
                    boardVersion={view.version}
                  />
                )}
              {tray && edition && rules && (
                <PieceBox
                  key={pieceScope}
                  tableId={table.id}
                  edition={edition}
                  rules={rules}
                  view={view}
                  busy={busy}
                  dest={dest}
                  choose={armPiece}
                  design={designing}
                  read={read}
                  drag={pieces}
                  dragScope={dragScope}
                />
              )}
              {(scene || canInstall || hide) && (
                <button
                  className="tw-toggle"
                  title="切换侧栏"
                  aria-expanded={!hide}
                  onClick={() => collapse(!hide)}
                >
                  <ChevronRight />
                </button>
              )}
              {(dest || markers) && (
                <button
                  className={tray && dest ? "tw-tip tw-piece-tip" : "tw-tip"}
                  onClick={() => {
                    deploy("");
                    annotate(false);
                    from(undefined);
                  }}
                >
                  {tray && dest ? (
                    placing ? (
                      <>
                        <b>{placing.name}</b>点格落子或方向键＋回车
                      </>
                    ) : (
                      "等待核对桌卡"
                    )
                  ) : dest ? (
                    "点击地图部署棋子"
                  ) : start ? (
                    "选择范围终点"
                  ) : (
                    "点击地图标记"
                  )}
                  {" · 取消"}
                </button>
              )}
              {failure}
              {view.movementLocked && (
                <p className="tw-movement-lock" role="status">
                  {host ? "演出中 · 玩家移动已锁定" : "演出中 · 暂时无法移动"}
                </p>
              )}
              {sideways && !view.movementLocked && (
                <p className="tw-turn" role="status">
                  <RotateCw />
                  把手机横过来，地图会更大。画面没有跟着转时，请先关闭手机的竖屏锁定。
                </p>
              )}
            </div>
            <div className="tw-panel" aria-busy={busy}>
              {ended && <p>已结束 · 只读回顾</p>}
              {live && s.enabled && events && (
                <Cutscene
                  table={table}
                  me={me}
                  stage={stage}
                  read={read}
                  mapVersion={view.version}
                />
              )}
              {host && !live && !ended && (s.enabled || canInstall) && (
                <section>
                  <h3>场景布置</h3>
                  {canInstall && (
                    <>
                      <button
                        className="tm-primary"
                        disabled={busy}
                        onClick={() => setInstalling(true)}
                      >
                        <Upload />
                        发布地图与事件
                      </button>
                      {installed === view.version ? (
                        <p role="status">地图与事件已发布，开团后可在侧栏管理演出。</p>
                      ) : (
                        <small>
                          选择{studio ? "地图工程、双人牢房或章节快照" : "地图工程或双人牢房"}
                          ，绑定角色卡后再确认。
                        </small>
                      )}
                    </>
                  )}
                  {s.enabled && (
                    <>
                      <button
                        className={canInstall ? undefined : "tm-primary"}
                        onClick={() => void publish(demo())}
                      >
                        载入三场景示例
                      </button>
                      <button onClick={() => input.current?.click()}>
                        <Upload />
                        发布地图工程
                      </button>
                      <small>
                        以上两项只发布地图和 NPC，不安装事件。玩家棋子由{hostName}另行部署。
                      </small>
                      <input
                        ref={input}
                        hidden
                        type="file"
                        accept=".json"
                        onChange={async (e) => {
                          const f = e.target.files?.[0];
                          e.target.value = "";
                          if (!f) return;
                          try {
                            const data = await parseMap(f);
                            await publish(data.project, data);
                          } catch (err) {
                            setError((err as Error).message);
                          }
                        }}
                      />
                    </>
                  )}
                  <a href="/tactical-map.html" target="_blank" rel="noreferrer">
                    打开地图编辑器 ↗
                  </a>
                </section>
              )}
              {s.enabled && (
                <section>
                  <h3>
                    {s.turn === "free"
                      ? pixel || investigation
                        ? "自由行动"
                        : "自由战棋"
                      : `第 ${view.round} ${dndGrid ? "移动回合" : "回合"} · ${s.turn === "shared" ? "统一" : "顺序"}`}
                  </h3>
                  <small>
                    {s.free ? "自由移动" : "按格移动"} ·{" "}
                    {s.fog
                      ? { team: "全队共享", individual: "独立视野", faction: "阵营视野" }[s.share]
                      : "无迷雾"}
                  </small>
                  {dndGrid && s.turn !== "free" && (
                    <small>移动回合只控制棋盘移动，不会开始战斗或推进先攻。</small>
                  )}
                  {host && live && s.turn !== "free" && (
                    <small>{hostName}移动棋子不扣移动额度。</small>
                  )}
                  {s.turn === "ordered" && view.turnId && (
                    <p>
                      {dndGrid ? "当前移动" : "当前行动"} ·{" "}
                      {actors.find((p) => p.id === view.turnId)?.name}
                    </p>
                  )}
                  {live && host && s.turn !== "free" && (
                    <button className="tm-primary" onClick={() => send({ op: "round" })}>
                      {!view.round
                        ? dndGrid
                          ? "开始移动回合"
                          : "开始回合"
                        : s.turn === "ordered" && view.order?.at(-1) !== view.turnId
                          ? dndGrid
                            ? "下一位移动"
                            : "下一位"
                          : dndGrid
                            ? "下一移动回合"
                            : "下一回合"}
                    </button>
                  )}
                  {host && !ended && s.turn === "ordered" && (
                    <details>
                      <summary>{dndGrid ? "调整移动顺序" : "调整行动顺序"}</summary>
                      {view.order?.map((id, i) => (
                        <button
                          key={id}
                          disabled={!i}
                          onClick={() => {
                            const ids = view.order!.slice();
                            [ids[i], ids[i - 1]] = [ids[i - 1], ids[i]];
                            void send({ op: "order", ids });
                          }}
                        >
                          ↑ {actors.find((p) => p.id === id)?.name}
                        </button>
                      ))}
                    </details>
                  )}
                </section>
              )}
              <CardReview compact={tray}>
                {!tray && (
                  <h3>{host ? (investigation ? "调查员与 NPC" : "审卡与部署") : "我的棋子"}</h3>
                )}
                {investigation && (
                  <small>
                    移动取自 MOV，视野由守密人设置。生命和状态跟随档案，沙盘回合由守密人单独推进。
                  </small>
                )}
                {view.cards.map((card) => {
                  const d = view.designs.find((v) => v.id === card.id);
                  return (
                    <div className="tw-card" key={card.id}>
                      <b>
                        {investigation && !card.owner ? "NPC · " : ""}
                        {card.name}
                      </b>
                      <small>
                        移动 {card.movement ?? s.move} · 视野 {card.vision ?? s.vision}
                        {card.down ? " · 倒地" : ""}
                      </small>
                      <div className="tm-row">
                        {!ended && <button onClick={() => designing(card.id)}>{bind}</button>}
                        {!tray && host && scene && !ended && s.enabled && (
                          <button aria-pressed={dest === card.id} onClick={() => armPiece(card.id)}>
                            部署
                          </button>
                        )}
                      </div>
                      {d?.lamp && (
                        <>
                          <small>
                            {d.lamp.name} · {d.lamp.range} 格 / {d.lamp.angle}° ·{" "}
                            {d.fromInventory
                              ? card.equipment?.includes(d.lamp.name)
                                ? "背包 · "
                                : "已移出背包 · "
                              : "自定义 · "}
                            {d.approved ? "已批准" : "待审"}
                          </small>
                          {host && !ended && (
                            <button
                              disabled={!!d.fromInventory && !card.equipment?.includes(d.lamp.name)}
                              onClick={() =>
                                send({ op: "approve", id: card.id, allow: !d.approved })
                              }
                            >
                              {d.approved ? "撤销批准" : "批准光源"}
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  );
                })}
                {!view.cards.length && <p>玩家加入或{hostName}添加 NPC 后显示。</p>}
              </CardReview>
              {scene && s.enabled && (
                <>
                  <section>
                    <h3>场上棋子 · {scene.pawns.length}</h3>
                    {scene.pawns.map((t) => (
                      <button
                        key={t.id}
                        aria-pressed={t.id === selected}
                        onClick={() => {
                          select(t.id);
                          deploy("");
                          setTool("move");
                        }}
                      >
                        {t.hidden ? "隐 · " : ""}
                        {t.name}
                        {t.remaining !== undefined && s.turn !== "free"
                          ? ` · ${+t.remaining.toFixed(2)} 格`
                          : ""}
                        {t.down ? " · 倒地" : ""}
                      </button>
                    ))}
                    {pawn && (
                      <PawnTools
                        {...{ table, pawn, send, host, ended }}
                        updateBar={async (bar, current) => {
                          if (!pawn.owner || !bar.field || !Number.isFinite(current)) return;
                          try {
                            await saveTableCustomSheet(table.id, pawn.owner, {
                              values: {
                                [bar.field]: bar.resource ? { current, max: bar.max } : current,
                              },
                            });
                            await read();
                            window.dispatchEvent(
                              new CustomEvent("agencyos-sheet-sync", { detail: table.id }),
                            );
                          } catch (e) {
                            setError((e as Error).message);
                          }
                        }}
                      />
                    )}
                  </section>
                  {host && !ended && (
                    <section>
                      <h3>场景工具</h3>
                      <p>右键地图格打开菜单，可揭示物品、添加光源、设置集结点或修改视线遮挡。</p>
                      <button
                        onClick={() => {
                          deploy("");
                          annotate(false);
                          inspect({ p: { x: 0, y: 0 } });
                        }}
                      >
                        按坐标设置地图格
                      </button>
                      <details
                        open={transferring}
                        onToggle={(e) => setTransferring(e.currentTarget.open)}
                      >
                        <summary>集体传送</summary>
                        <p>
                          切换到目标场景，再选择集结点组和要传送的棋子。地图上会突出这一组的集结点。
                        </p>
                        {spawnColors ? (
                          <SpawnChoice
                            label="集结点组"
                            spawns={spawns}
                            colors={spawnColors}
                            value={rally ?? ""}
                            pick={groupName}
                          />
                        ) : (
                          <p>这个场景还没有集结点。</p>
                        )}
                        {actors.map((t) => (
                          <label key={t.id} className="tw-check">
                            <input
                              type="checkbox"
                              checked={party.includes(t.id)}
                              onChange={(e) =>
                                choose(
                                  e.target.checked
                                    ? [...party, t.id]
                                    : party.filter((id) => id !== t.id),
                                )
                              }
                            />
                            {t.name}
                          </label>
                        ))}
                        <button
                          disabled={!party.length || !rally}
                          onClick={() =>
                            send({ op: "transfer", scene: scene.id, ids: party, group: rally })
                          }
                        >
                          随机分配落点
                        </button>
                      </details>
                      <details>
                        <summary>天气与揭示演出</summary>
                        <label>
                          天气
                          <select
                            value={scene.weather ?? "clear"}
                            onChange={(e) =>
                              send({
                                op: "weather",
                                scene: scene.id,
                                weather: e.target.value,
                                effect: scene.effect ?? "none",
                              })
                            }
                          >
                            {Object.entries(weatherNames).map(([v, n]) => (
                              <option key={v} value={v}>
                                {n}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label>
                          揭示物件时
                          <select
                            value={scene.effect ?? "none"}
                            onChange={(e) =>
                              send({
                                op: "weather",
                                scene: scene.id,
                                weather: scene.weather ?? "clear",
                                effect: e.target.value,
                              })
                            }
                          >
                            {Object.entries(effects).map(([v, n]) => (
                              <option key={v} value={v}>
                                {n}
                              </option>
                            ))}
                          </select>
                        </label>
                      </details>
                    </section>
                  )}
                  {!ended && (
                    <section>
                      <h3>地图标注</h3>
                      <input
                        placeholder="标注内容"
                        value={note}
                        maxLength={80}
                        onChange={(e) => write(e.target.value)}
                      />
                      <div className="tw-pair">
                        <select
                          value={kind}
                          onChange={(e) => {
                            markKind(e.target.value);
                            from(undefined);
                          }}
                        >
                          <option value="pin">地点</option>
                          <option value="circle">圆形</option>
                          <option value="arrow">箭头</option>
                          <option value="rect">矩形</option>
                        </select>
                        <button
                          onClick={() => {
                            deploy("");
                            from(undefined);
                            annotate(!markers);
                            setTool("move");
                          }}
                        >
                          标注
                        </button>
                      </div>
                      <small>
                        玩家每人最多 {view.policy.annotations ?? 3} 个，长期记录推荐使用线索板。
                      </small>
                      {scene.marks
                        ?.filter((a) => host || a.author === me)
                        .map((a) => (
                          <button key={a.id} onClick={() => send({ op: "unmark", id: a.id })}>
                            移除 · {a.text || a.kind}
                          </button>
                        ))}
                    </section>
                  )}
                  <section>
                    <label>
                      本机音量
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.05}
                        value={Number.isFinite(volume) ? volume : (view.policy.volume ?? 0.35)}
                        onChange={(e) => {
                          adjust(+e.target.value);
                          try {
                            localStorage.setItem("agencyos:tactical-volume", e.target.value);
                          } catch {
                            /* Private mode */
                          }
                        }}
                      />
                    </label>
                    <label className="tw-check">
                      <input
                        type="checkbox"
                        checked={reducedMotion}
                        onChange={(e) => {
                          setReducedMotion(e.target.checked);
                          try {
                            localStorage.setItem(
                              "agencyos:tactical-reduced-motion",
                              String(e.target.checked),
                            );
                          } catch {
                            /* Still applies for the rest of this visit. */
                          }
                        }}
                      />
                      减少动态效果
                    </label>
                    <small>系统已开启减少动态效果时，始终使用静态画面。</small>
                  </section>
                </>
              )}
            </div>
          </div>
          {canInstall && installing && (
            <InstallDialog
              key={`${table.id}:${me}:${studio}`}
              table={table}
              view={view}
              studio={studio}
              receive={receive}
              settings={() => configure(true)}
              close={() => setInstalling(false)}
              installed={(version) => {
                resetPlacement();
                setInstalled(version);
                setInstalling(false);
              }}
            />
          )}
          {settings && host && (
            <Settings
              name={name}
              investigation={investigation}
              view={view}
              live={live}
              send={send}
              close={() => configure(false)}
            />
          )}
          {design && !ended && view.cards.some((card) => card.id === design) && (
            <Design
              key={`${pieceScope}:${design}`}
              monster={!!edition && view.cards.some((c) => c.id === design && !c.owner)}
              title={bind}
              view={view}
              cardId={design}
              send={send}
              close={() => designing("")}
            />
          )}
          {menu && scene && host && !ended && (
            <ContextMenu
              key={`${menu.at.x},${menu.at.y}`}
              label={`场景格 ${menu.p.x}, ${menu.p.y}`}
              title={`场景格 (${menu.p.x}, ${menu.p.y})`}
              at={menu.at}
              items={cellMenu({
                scene,
                point: menu.p,
                players: table.players,
                colors: spawnColors,
                current: rally ?? group,
                remember: groupName,
                cell: (kind, patch) =>
                  void send({ op: "cell", scene: scene.id, ...menu.p, kind, ...patch }),
                more: (field) => inspect({ p: menu.p, field }),
              })}
              close={() => openMenu(undefined)}
            />
          )}
          {cellAt && scene && host && (
            <CellDialog
              key={`${cellAt.p.x},${cellAt.p.y},${cellAt.field}`}
              point={cellAt.p}
              field={cellAt.field}
              table={table}
              scene={scene}
              colors={spawnColors}
              current={rally ?? group}
              remember={groupName}
              close={() => inspect(undefined)}
              send={send}
            />
          )}
        </>
      ) : (
        <div className="tw-empty">正在读取{name}…</div>
      )}
    </div>
  );
  return (
    <>
      {createPortal(content, popup && mode === "window" ? popup.document.body : document.body)}
      {box}
    </>
  );
}
function PawnTools({
  pawn: t,
  updateBar,
  table,
  host,
  ended,
  send,
}: {
  pawn: Scene["pawns"][number];
  updateBar: (bar: import("./model").TacticalBar, current: number) => Promise<void>;
  table: TacticalTable;
  host: boolean;
  ended: boolean;
  send: Send;
}) {
  const act = (op: string, patch: Record<string, unknown>) => send({ op, id: t.id, ...patch });
  return (
    <div className="tw-card" key={t.id}>
      <strong>
        {t.name} · {t.x}, {t.y}
      </strong>
      {t.bars?.map((b, i) => (
        <small key={i}>
          {b.name} {b.current} / {b.max}
          {host && !ended && t.owner && table.module === "dice-chat" && b.field && (
            <form
              className="tw-pair"
              key={b.current}
              onSubmit={(e) => {
                e.preventDefault();
                void updateBar(b, Number(new FormData(e.currentTarget).get("current")));
              }}
            >
              <input
                name="current"
                aria-label={b.name + "当前值"}
                type="number"
                required
                defaultValue={b.current}
              />
              <button>写回卡片</button>
            </form>
          )}
        </small>
      ))}
      {t.controls && (
        <small>
          视野 {t.vision} 格 · 移动 {t.move} 格
        </small>
      )}
      {!ended && t.controls && (
        <>
          {t.portal && (
            <button className="tm-primary" disabled={t.locked} onClick={() => act("portal", {})}>
              通过入口
            </button>
          )}
          {t.canSwitch && (
            <button aria-pressed={t.on} onClick={() => act("switch", { on: !t.on })}>
              {t.on ? "关闭光源" : "打开光源"}
            </button>
          )}
          <div className="tw-dir">
            {["↓", "←", "→", "↑"].map((v, facing) => (
              <button
                key={v}
                disabled={t.locked}
                aria-pressed={t.facing === facing}
                onClick={() => act("face", { facing })}
              >
                {v}
              </button>
            ))}
          </div>
          <label>
            情绪标记
            <select value={t.icon ?? ""} onChange={(e) => act("emotion", { icon: e.target.value })}>
              {moods.map(([k, name]) => (
                <option key={k} value={k}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          {host && (
            <>
              {!t.owner && (
                <label>
                  控制权
                  <select
                    value={t.controller ?? ""}
                    onChange={(e) => act("manage", { controller: e.target.value || null })}
                  >
                    <option value="">{table.module === "coc7" ? "守密人" : "主持"}</option>
                    {table.players.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.displayName}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <label>
                阵营
                <input
                  defaultValue={t.faction}
                  maxLength={24}
                  onBlur={(e) => {
                    if (e.target.value.trim() && e.target.value !== t.faction)
                      void act("manage", { faction: e.target.value });
                  }}
                />
              </label>
              <div className="tw-pair">
                <button onClick={() => act("manage", { hidden: !t.hidden })}>
                  {t.hidden ? "显示" : "隐藏"}
                </button>
                <button onClick={() => act("manage", { locked: !t.held })}>
                  {t.held ? "解锁" : "锁定"}
                </button>
              </div>
              <label>
                姿态
                <select
                  value={t.override === undefined ? "auto" : String(t.override)}
                  onChange={(e) =>
                    act("manage", {
                      override: e.target.value === "auto" ? null : e.target.value === "true",
                    })
                  }
                >
                  <option value="auto">跟随角色卡</option>
                  <option value="true">倒地</option>
                  <option value="false">站立</option>
                </select>
              </label>
              <button
                className="tm-danger"
                onClick={() => {
                  if (confirm("将棋子移出地图？")) void act("manage", { remove: true });
                }}
              >
                移出地图
              </button>
            </>
          )}
        </>
      )}
    </div>
  );
}
function CellDialog({
  point,
  field,
  scene,
  table,
  colors,
  current,
  remember,
  close,
  send,
}: {
  point: Point;
  /** The field to start in, when the cell menu sent the host here for a value of their own. */
  field?: CellField;
  scene: LiveScene;
  table: TacticalTable;
  /** The scene's rally group colours, as on the map. */
  colors?: ReadonlyMap<string, string>;
  /** The rally group to offer when this cell has no rally point. */
  current: string;
  remember: (group: string) => void;
  close: () => void;
  send: Send;
}) {
  const [p, set] = useState(point),
    [user, target] = useState(table.players[0]?.id ?? ""),
    [range, distance] = useState(6),
    [group, name] = useState(
      () => scene.spawns?.find((l) => l.x === point.x && l.y === point.y)?.group ?? current,
    ),
    [tile, change] = useState(20),
    [failed, fail] = useState(false);
  const radius = useRef<HTMLInputElement>(null),
    naming = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const input = field === "light" ? radius.current : field === "group" ? naming.current : null;
    input?.focus();
    input?.select();
  }, [field]);
  const { hidden, wall, lamp, spawn } = cellState(scene, p);
  const rally = group.trim();
  async function cell(kind: string, patch: Record<string, unknown> = {}) {
    if (await send({ op: "cell", scene: scene.id, ...p, kind, ...patch })) close();
    else fail(true);
  }
  return (
    <Dialog title="场景格设置" close={close}>
      <div className="tw-pair">
        {(["x", "y"] as const).map((k) => (
          <label key={k}>
            {k.toUpperCase()}
            <input
              type="number"
              min={0}
              max={(k === "x" ? scene.width : scene.height) - 1}
              value={p[k]}
              onChange={(e) => set({ ...p, [k]: +e.target.value })}
            />
          </label>
        ))}
      </div>
      <div className="tw-pair">
        <button onClick={() => cell(hidden ? "reveal" : "hide")}>
          {hidden ? "向全员揭示物件" : "隐藏物件和摆件"}
        </button>
        <button onClick={() => cell(wall ? "passage" : "wall")}>
          {wall ? "允许视线穿过" : "遮挡视线"}
        </button>
      </div>
      <div className="tw-pair">
        <select aria-label="指定玩家" value={user} onChange={(e) => target(e.target.value)}>
          {table.players.map((p) => (
            <option key={p.id} value={p.id}>
              {p.displayName}
            </option>
          ))}
        </select>
        <button disabled={!user} onClick={() => cell("private", { user })}>
          仅向该玩家揭示
        </button>
      </div>
      <div className="tw-pair">
        <select value={tile} onChange={(e) => change(+e.target.value)}>
          {[...cellProps, [0, "移除摆件"] as const].map(([v, t]) => (
            <option key={v} value={v}>
              {t}
            </option>
          ))}
        </select>
        <button onClick={() => cell("prop", { tile })}>临时摆放</button>
      </div>
      <div className="tw-pair">
        <label>
          光源半径
          <input
            ref={radius}
            type="number"
            min={1}
            max={64}
            value={range}
            onChange={(e) => distance(+e.target.value)}
          />
        </label>
        <button onClick={() => cell("light", { range })}>设置光源</button>
      </div>
      {lamp && <button onClick={() => cell("removeLight")}>移除光源 · {lamp.range} 格</button>}
      <div className="tw-pair">
        <label>
          集结点组
          <input
            ref={naming}
            value={group}
            maxLength={30}
            placeholder="新分组名称"
            onChange={(e) => name(e.target.value)}
          />
        </label>
        <button
          disabled={!rally || spawn?.group === rally}
          onClick={() => {
            remember(rally);
            void cell("spawn", { group: rally });
          }}
        >
          {spawn?.group === rally ? "已是该组集结点" : "设为集结点"}
        </button>
      </div>
      {colors && (
        <SpawnChoice
          label="已有的集结点组"
          spawns={scene.spawns}
          colors={colors}
          value={rally}
          pick={name}
        />
      )}
      {spawn && <button onClick={() => cell("removeSpawn")}>移除集结点 · {spawn.group}</button>}
      {failed && <p role="alert">未保存，请检查坐标和设置。</p>}
    </Dialog>
  );
}
