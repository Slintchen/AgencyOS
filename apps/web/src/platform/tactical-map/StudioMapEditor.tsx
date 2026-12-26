import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
  type RefObject,
} from "react";
import type { MapSource } from "../../../../../packages/studio-core/mapSource.js";
import { usePlatformTheme } from "../theme";
import type { Workspace } from "./MapDialogs";
import { MapEditor } from "./MapEditor";
import { memoryBackgrounds } from "./mapSession";
import { emptyScene } from "./model";
import { downloadMap, openMapSource, packMapSource } from "./projectFile";
import { restoreProject } from "./scenes";
import { sample } from "./sheets";
import { focusedField, prepareStudioMapCommand, type StudioMapCommand } from "./studioMapCommand";
import "./studioMapEditor.css";

type Props = {
  source?: MapSource;
  onSave: (source: MapSource, imported: boolean) => Promise<void>;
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
  const root = useRef<HTMLDivElement>(null);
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
    <div
      ref={root}
      className="tm-chapter-map agency-workspace"
      data-platform-theme={theme}
      aria-busy={busy}
    >
      {session ? (
        <MapEditor
          embedded
          session={{
            ...session,
            busy,
            actions: (design) => (
              <Actions
                {...props}
                root={root}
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
  root,
  design,
  backgrounds,
  chapterTitle,
  onSave,
  onCancel,
  setBusy,
}: Omit<Props, "source"> & {
  root: RefObject<HTMLElement | null>;
  design: Workspace;
  backgrounds: ReturnType<typeof memoryBackgrounds>;
  setBusy: (busy: boolean) => void;
}) {
  const [pending, setPending] = useState<"save" | "export">();
  const [failure, setFailure] = useState("");
  const running = useRef(false);
  const committed = useRef<Workspace | null>(null);
  useLayoutEffect(() => {
    committed.current = design;
    return () => {
      committed.current = null;
    };
  }, [design]);
  // Let the click and the shortcut handle (possibly cancelled) blur through the same command.
  function keepFieldFocused(e: MouseEvent<HTMLButtonElement>) {
    if (e.button === 0 && root.current && focusedField(root.current)) e.preventDefault();
  }
  async function run(command: StudioMapCommand) {
    const ready = prepareStudioMapCommand(command, running.current, root.current, committed);
    if (!ready) return;
    if (!ready.action) return setFailure(ready.error);
    const { action, project, sheets } = ready;
    running.current = true;
    setBusy(true);
    setPending(action);
    setFailure("");
    try {
      if (action === "save") {
        const packed = await packMapSource(project, sheets, backgrounds.readBlob);
        if (committed.current) await onSave(packed, backgrounds.imported);
      } else await downloadMap(project, sheets, backgrounds.readBlob);
    } catch (e) {
      if (committed.current)
        setFailure(`${e instanceof Error ? e.message : "地图处理失败。"} 可重试或导出地图。`);
    } finally {
      running.current = false;
      if (committed.current) {
        setPending(undefined);
        setBusy(false);
      }
    }
  }
  const shortcut = useEffectEvent((e: KeyboardEvent) => void run(e));
  useEffect(() => {
    const handle = (e: KeyboardEvent) => shortcut(e);
    window.addEventListener("keydown", handle, true);
    return () => {
      window.removeEventListener("keydown", handle, true);
    };
  }, []);
  return (
    <div className="tm-chapter-bar">
      <button type="button" disabled={!!pending} onClick={onCancel}>
        取消
      </button>
      <button
        type="button"
        disabled={!!pending}
        onMouseDown={keepFieldFocused}
        onClick={() => void run("export")}
      >
        {pending === "export" ? "导出中…" : "导出地图"}
      </button>
      <button
        type="button"
        disabled={!!pending}
        className="tm-chapter-save"
        title={`保存并返回${chapterTitle} (Ctrl / ⌘ + S)`}
        onMouseDown={keepFieldFocused}
        onClick={() => void run("save")}
      >
        {pending === "save" ? "保存中…" : `保存并返回${chapterTitle}`}
      </button>
      {failure && <span role="alert">{failure}</span>}
    </div>
  );
}
