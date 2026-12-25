import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { MapSource } from "../../../../../packages/studio-core/mapSource.js";
import { usePlatformTheme } from "../theme";
import type { Workspace } from "./MapDialogs";
import { MapEditor } from "./MapEditor";
import { memoryBackgrounds } from "./mapSession";
import { emptyScene } from "./model";
import { downloadMap, openMapSource, packMapSource } from "./projectFile";
import { restoreProject } from "./scenes";
import { sample } from "./sheets";
import "./studioMapEditor.css";

type Props = {
  source?: MapSource;
  onSave: (source: MapSource) => Promise<void>;
  onCancel: () => void;
  chapterTitle: string;
};

async function begin(source?: MapSource) {
  const { project, sheets, images } = source
    ? await openMapSource(source)
    : {
        project: restoreProject({ scene: emptyScene("空白地图", 25, 14) }),
        sheets: [sample],
        images: new Map(),
      };
  return { initial: { project, sheets }, backgrounds: memoryBackgrounds(images) };
}

/** One mount is one editing session. Parent re-renders must not reset an unsaved map. */
export function StudioMapEditor({ source, ...props }: Props) {
  const { theme } = usePlatformTheme();
  const [seed] = useState(source);
  const [session, setSession] = useState<Awaited<ReturnType<typeof begin>>>();
  const [failure, setFailure] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    void begin(seed).then(
      (result) => {
        if (live) setSession(result);
      },
      (e) => {
        if (live) setFailure(e instanceof Error ? e.message : "无法打开地图工程");
      },
    );
    return () => {
      live = false;
    };
  }, [seed]);
  return (
    <div className="tm-chapter-map agency-workspace" data-platform-theme={theme} aria-busy={busy}>
      {session ? (
        <MapEditor
          embedded
          session={{
            ...session,
            busy,
            actions: (design) => (
              <Actions
                {...props}
                design={design}
                backgrounds={session.backgrounds}
                setBusy={setBusy}
              />
            ),
          }}
        />
      ) : (
        <div className="tm-chapter-bar">
          {failure ? (
            <span role="alert">地图未打开：{failure}</span>
          ) : (
            <span role="status">正在读取地图和图片…</span>
          )}
          <button type="button" onClick={props.onCancel}>
            取消并返回
          </button>
        </div>
      )}
    </div>
  );
}

function Actions({
  design: { project, sheets },
  backgrounds,
  chapterTitle,
  onSave,
  onCancel,
  setBusy,
}: Omit<Props, "source"> & {
  design: Workspace;
  backgrounds: ReturnType<typeof memoryBackgrounds>;
  setBusy: (busy: boolean) => void;
}) {
  const [pending, setPending] = useState<"save" | "export">();
  const [failure, setFailure] = useState("");
  const running = useRef(false);
  const live = useRef(false);
  async function run(action: "save" | "export") {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setPending(action);
    setFailure("");
    try {
      if (action === "save") {
        const packed = await packMapSource(project, sheets, backgrounds.readBlob);
        if (live.current) await onSave(packed);
      } else await downloadMap(project, sheets, backgrounds.readBlob);
    } catch (e) {
      if (live.current) setFailure(e instanceof Error ? e.message : "地图处理失败，请重试。");
    } finally {
      running.current = false;
      if (live.current) {
        setPending(undefined);
        setBusy(false);
      }
    }
  }
  const shortcut = useEffectEvent((e: KeyboardEvent) => {
    const save = (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s";
    if (!save && !running.current) return;
    e.stopImmediatePropagation();
    if (save || e.key === "F5") e.preventDefault();
    if (save && !e.repeat && !e.isComposing && !document.querySelector("dialog[open]"))
      void run("save");
  });
  useEffect(() => {
    live.current = true;
    const handle = (e: KeyboardEvent) => shortcut(e);
    window.addEventListener("keydown", handle, true);
    return () => {
      live.current = false;
      window.removeEventListener("keydown", handle, true);
    };
  }, []);
  return (
    <div className="tm-chapter-bar">
      <button type="button" disabled={!!pending} onClick={onCancel}>
        取消
      </button>
      <button type="button" disabled={!!pending} onClick={() => void run("export")}>
        {pending === "export" ? "导出中…" : "导出地图"}
      </button>
      <button
        type="button"
        disabled={!!pending}
        className="tm-chapter-save"
        title={`保存并返回${chapterTitle} (Ctrl / ⌘ + S)`}
        onClick={() => void run("save")}
      >
        {pending === "save" ? "保存中…" : `保存并返回${chapterTitle}`}
      </button>
      {failure && <span role="alert">{failure} 可重试或导出地图。</span>}
    </div>
  );
}
