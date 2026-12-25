import { useContext, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { MapSession } from "../../mapSession";
import {
  Activity,
  Check,
  ChevronDown,
  CircleHelp,
  Eye,
  FolderOpen,
  GalleryHorizontalEnd,
  Layers3,
  Maximize2,
  Moon,
  PencilRuler,
  Redo2,
  Settings2,
  Sun,
  Undo2,
  X,
} from "lucide-react";
import logo from "../../../../assets/run/logo.webp";
import { usePlatformTheme } from "../../../theme";
import type { Mode } from "../../model";
import { Credits } from "../../Panels";
import { activeRoom, type Project } from "../../scenes";
import { StudioHelp } from "./Help";
import "../../../themes/agency-tokens.css";
import "./shell.css";

export type StudioShellProps = {
  embedded: boolean;
  busy?: boolean;
  mode: Mode;
  changeMode: (mode: Mode) => void;
  project: Project;
  roomId?: string;
  sceneName?: string;
  saved: boolean;
  unreadable?: boolean;
  canUndo: boolean;
  canRedo: boolean;
  undo: () => void;
  redo: () => void;
  open: (which: "files" | "gallery" | "resize") => void;
  manage: () => void;
  go: (roomId: string) => void;
  sidebar: ReactNode;
  children: ReactNode;
  dialogs?: ReactNode;
};

const modes = [
  ["edit", "编辑地图", PencilRuler],
  ["host", "主持试跑", null],
  ["player", "玩家预览", Eye],
] as const;

function History({ canUndo, canRedo, undo, redo }: StudioShellProps) {
  return (
    <>
      <button
        type="button"
        title="撤销 (Ctrl + Z)"
        aria-label="撤销"
        disabled={!canUndo}
        onClick={undo}
      >
        <Undo2 />
      </button>
      <button
        type="button"
        title="重做 (Ctrl + Y)"
        aria-label="重做"
        disabled={!canRedo}
        onClick={redo}
      >
        <Redo2 />
      </button>
    </>
  );
}

export function StudioShell(props: StudioShellProps) {
  const {
    embedded,
    mode,
    changeMode,
    open,
    project,
    manage,
    go,
    saved,
    unreadable,
    sidebar,
    children,
    dialogs,
    roomId = project.active,
    sceneName = activeRoom(project).history.scene.name,
  } = props;
  const { theme, isDark, toggleTheme } = usePlatformTheme();
  const session = useContext(MapSession);
  const header = useRef<HTMLElement>(null);
  const drawer = useRef<HTMLDialogElement>(null);
  const help = useRef<HTMLDialogElement>(null);
  const drawerId = useId();
  const [narrow, setNarrow] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const editing = mode === "edit";
  const player = mode === "player";
  const Root = embedded ? "div" : "main";

  // The workspace navigation takes space even on wide screens. Size the rail to the
  // editor itself; never move or remount the native board when the drawer opens.
  useLayoutEffect(() => {
    const editor = header.current!.parentElement!;
    const measure = () => setNarrow(editor.clientWidth <= 960);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(editor);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    drawer.current?.close();
    setExpanded(false);
  }, [mode, narrow]);

  const railLabel = editing ? "场景、图层和事件" : "试跑监视";
  const rail = !player && (
    <aside
      className="ev-rail"
      aria-label={railLabel}
      onClick={(e) => {
        if ((e.target as Element).closest(".tm-layers button, [data-close-rail]"))
          drawer.current?.close();
      }}
    >
      <div className="ev-rail-heading">
        <h2>{editing ? "场景" : "主持试跑"}</h2>
        <button
          type="button"
          title="场景导航"
          aria-label="场景导航"
          aria-haspopup="dialog"
          onClick={() => open("gallery")}
        >
          <GalleryHorizontalEnd />
          <span>场景导航</span>
        </button>
        {editing ? (
          <>
            <button
              type="button"
              title="调整画布"
              aria-label="调整画布"
              onClick={() => open("resize")}
            >
              <Maximize2 />
            </button>
            <button type="button" title="管理场景" aria-label="管理场景" onClick={manage}>
              <Settings2 />
            </button>
          </>
        ) : (
          <span className="ev-run-mark" aria-hidden="true" />
        )}
        {narrow && (
          <button type="button" aria-label="收起侧栏" onClick={() => drawer.current?.close()}>
            <X />
          </button>
        )}
      </div>
      <div className="ev-scene">
        <span aria-hidden="true">
          {String(project.rooms.findIndex((r) => r.id === roomId) + 1).padStart(2, "0")}
        </span>
        <select
          className="tm-scene"
          aria-label="切换场景"
          title={sceneName}
          value={roomId}
          onChange={(e) => {
            go(e.target.value);
            drawer.current?.close();
          }}
        >
          {project.rooms.map((room) => (
            <option key={room.id} value={room.id}>
              {room.history.scene.name}
            </option>
          ))}
        </select>
        <ChevronDown />
      </div>
      {sidebar}
      {editing && (
        <div className="ev-rail-hints">
          <div>
            <kbd>Alt</kbd> + 点击地格，定位事件
          </div>
          <div>
            <kbd>F5</kbd> 主持试跑
          </div>
        </div>
      )}
    </aside>
  );

  return (
    <Root
      className={embedded ? "tm tm-studio tm-embedded tm-themed" : "tm tm-studio agency-workspace"}
      role={embedded ? "region" : undefined}
      aria-label="地图编辑器"
      inert={props.busy}
      data-platform-theme={embedded ? undefined : theme}
      data-mode={mode}
      data-drawer={(narrow && !player) || undefined}
    >
      <header className="ev-mast" ref={header}>
        <div className="ev-wordmark">
          <img src={logo} alt="" width={45} height={40} />
          <b>AgencyOS</b>
          <span aria-hidden="true" />
          <h1>地图编辑器</h1>
        </div>
        <nav aria-label="工作模式">
          {modes.map(([id, name, Icon]) => (
            <button
              type="button"
              key={id}
              aria-pressed={mode === id}
              onClick={() => changeMode(id)}
            >
              {Icon ? <Icon /> : <span className="ev-run-mark" aria-hidden="true" />}
              {name}
            </button>
          ))}
        </nav>
        <div className="ev-account">
          {editing ? (
            <>
              {!session && saved && !unreadable && (
                <span className="ev-local" role="status">
                  <Check />
                  {new URLSearchParams(location.search).has("demo") ? "示例独立保存" : "本机已保存"}
                </span>
              )}
              {!narrow && <History {...props} />}
              <button
                className="ev-file"
                type="button"
                title="地图工程"
                aria-label="地图工程"
                aria-haspopup="dialog"
                onClick={() => open("files")}
              >
                <FolderOpen />
                <span>工程</span>
                <ChevronDown />
              </button>
            </>
          ) : (
            <span className="ev-local">{player ? "仅显示玩家可见内容" : "试跑不写入草稿"}</span>
          )}
          <button
            type="button"
            title="操作说明"
            aria-label="操作说明"
            aria-haspopup="dialog"
            onClick={() => help.current?.showModal()}
          >
            <CircleHelp />
          </button>
          <Credits />
          <button
            type="button"
            className="ev-tone"
            title="切换工作区明暗"
            aria-label={isDark ? "切换日间模式" : "切换夜间模式"}
            onClick={toggleTheme}
          >
            {isDark ? <Sun /> : <Moon />}
          </button>
        </div>
        {!session && editing && (!saved || unreadable) && (
          <strong className="ev-draft-warning" role="alert">
            {unreadable ? "草稿读取失败，未覆盖原稿。" : "本机保存失败，请检查剩余空间。"}
            请从「工程」导出副本。
          </strong>
        )}
      </header>
      {narrow && !player ? (
        <>
          <div className="ev-rail-bar">
            <button
              className="tm-primary"
              type="button"
              aria-expanded={expanded}
              aria-controls={drawerId}
              aria-haspopup="dialog"
              onClick={() => {
                drawer.current?.showModal();
                setExpanded(true);
              }}
            >
              {editing ? <Layers3 /> : <Activity />}
              {editing ? "图层与事件" : "试跑监视"}
            </button>
            <strong title={sceneName}>{sceneName}</strong>
            {editing && <History {...props} />}
          </div>
          <dialog
            className="ev-drawer"
            id={drawerId}
            ref={drawer}
            aria-label={railLabel}
            onClose={() => setExpanded(false)}
            onClick={(e) => {
              if (e.target === e.currentTarget) e.currentTarget.close();
            }}
          >
            {rail}
          </dialog>
        </>
      ) : (
        rail
      )}
      {children}
      {dialogs}
      <StudioHelp ref={help} />
    </Root>
  );
}
