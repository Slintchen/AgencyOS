import {
  Component,
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { useLocation } from "react-router-dom";
import {
  BookOpen,
  ContactRound,
  Dices,
  LayoutGrid,
  Lock,
  Map,
  MonitorSmartphone,
  Pin,
  Swords,
  Unlock,
  X,
} from "lucide-react";
import { labels, modes, type Mode } from "./types";
import { setCompanionActive } from "./activity";
import { watchRequests } from "./requests";
import { readCompanion, rememberCompanion, forgetCompanion } from "./restore";
import "./shell.css";

const PairPanel = lazy(() => import("./PairPanel"));
const icons = {
  map: Map,
  sheet: ContactRound,
  dice: Dices,
  clues: Pin,
  combat: Swords,
  keeper: BookOpen,
};
type Props = {
  me: string;
  tableId: string;
  mobile: boolean;
  screens: Partial<Record<Mode, (locked: boolean) => ReactNode>>;
};

// A broken optional panel must not cost the user the current room or unsent RP.
class PanelBoundary extends Component<{ children: ReactNode }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? (
      <p className="companion-empty" role="alert">
        副屏载入失败。请切换视图，或退出副屏后重试。
      </p>
    ) : (
      this.props.children
    );
  }
}

export default function Companion(props: Props) {
  return <RoomCompanion key={JSON.stringify([props.me, props.tableId])} {...props} />;
}

function RoomCompanion({ me, tableId, mobile, screens }: Props) {
  const { pathname } = useLocation();
  const available = modes.filter((mode) => !!screens[mode]);
  const [mode, setMode] = useState<Mode | null>(() => {
    if (!mobile) return null;
    const saved = readCompanion(me, tableId);
    return saved && saved !== "keeper" && screens[saved] ? saved : null;
  });
  const [locked, lock] = useState(true);
  const [picker, pick] = useState(false);
  const [note, explain] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const launcher = useRef<HTMLButtonElement>(null);
  const shell = useRef<HTMLElement>(null);
  const current = mode && screens[mode] ? mode : null;
  const active = current !== null;
  const interactive = current === "dice" || current === "clues" || current === "map";

  const choose = useCallback(
    (next: Mode) => {
      lock(true);
      if (!screens[next]) {
        explain("当前席位无法使用该副屏，请选择其他视图。");
        pick(true);
        return;
      }
      pick(false);
      explain("");
      setMode(next);
      if (next === "keeper") forgetCompanion(me, tableId);
      else rememberCompanion(me, tableId, next);
    },
    [me, tableId, screens],
  );
  const leave = useCallback(() => {
    forgetCompanion(me, tableId);
    setMode(null);
    pick(false);
    lock(true);
    launcher.current?.focus({ preventScroll: true });
  }, [me, tableId]);
  function openPicker() {
    lock(true);
    explain("");
    pick(true);
  }
  useLayoutEffect(() => watchRequests(pathname, tableId, choose), [pathname, tableId, choose]);
  useLayoutEffect(() => {
    if (!active) return;
    setCompanionActive(true);
    shell.current?.focus({ preventScroll: true });
    return () => setCompanionActive(false);
  }, [active]);
  useLayoutEffect(() => {
    if (picker && dialog.current && !dialog.current.open) dialog.current.showModal();
  }, [picker]);
  useEffect(() => {
    if (mode && !current) {
      setMode(null);
      lock(true);
      forgetCompanion(me, tableId);
    }
  }, [mode, current, me, tableId]);
  useEffect(() => {
    if (!active && !picker) return;
    function hide() {
      if (!document.hidden) return;
      lock(true);
      if (current === "keeper") {
        setMode(null);
        pick(true);
        explain("主持内容已收起，请重新选择。");
      }
    }
    function back(event: Event) {
      if (event.defaultPrevented || document.querySelector("dialog.companion-receive[open]"))
        return;
      event.preventDefault();
      if (picker) pick(false);
      else leave();
    }
    function escape(event: KeyboardEvent) {
      if (
        event.key !== "Escape" ||
        event.defaultPrevented ||
        document.querySelector('dialog[open], [aria-modal="true"]')
      )
        return;
      back(event);
    }
    document.addEventListener("visibilitychange", hide);
    window.addEventListener("agency:companion-back", back);
    window.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("visibilitychange", hide);
      window.removeEventListener("agency:companion-back", back);
      window.removeEventListener("keydown", escape);
    };
  }, [active, current, picker, leave]);

  if (!available.length) return null;
  return (
    <>
      <button
        type="button"
        ref={launcher}
        className="companion-launch"
        onClick={openPicker}
        aria-label={mobile ? "副屏" : "连接副屏"}
        title={mobile ? "打开跑团副屏" : "让手机显示本桌内容"}
      >
        <MonitorSmartphone size={17} />
        <span>{mobile ? "副屏" : "连接副屏"}</span>
      </button>
      {current &&
        createPortal(
          <section
            ref={shell}
            className="companion-shell"
            data-mode={current}
            data-locked={locked}
            tabIndex={-1}
            aria-label={`${labels[current]}副屏`}
          >
            <header className="companion-head">
              <button
                className="companion-switch"
                type="button"
                onClick={openPicker}
                aria-label="切换副屏"
              >
                <LayoutGrid size={18} />
                <span>切换</span>
              </button>
              <strong>{labels[current]}副屏</strong>
              {interactive ? (
                <button
                  className="companion-lock"
                  type="button"
                  aria-pressed={locked}
                  onClick={() => lock(!locked)}
                  aria-label={locked ? "解锁操作" : "锁定为只读"}
                >
                  {locked ? <Lock size={16} /> : <Unlock size={16} />}
                  <span>{locked ? "只读" : "可操作"}</span>
                </button>
              ) : (
                <span className="companion-readonly">只读</span>
              )}
              <button
                type="button"
                className="companion-exit"
                onClick={leave}
                aria-label="退出副屏"
              >
                <X size={19} />
                <span>退出</span>
              </button>
            </header>
            <div className="companion-body">
              <PanelBoundary key={current}>
                <Suspense
                  fallback={
                    <p className="companion-empty" role="status">
                      正在同步{labels[current]}…
                    </p>
                  }
                >
                  {screens[current]!(locked)}
                </Suspense>
              </PanelBoundary>
            </div>
          </section>,
          document.body,
        )}
      {picker &&
        createPortal(
          <dialog
            ref={dialog}
            className="companion-picker"
            aria-label="跑团副屏"
            onCancel={(e) => {
              e.preventDefault();
              pick(false);
            }}
          >
            <header>
              <strong>{mobile || active ? "选择副屏" : "连接手机副屏"}</strong>
              <button type="button" onClick={() => pick(false)} aria-label="关闭副屏选择">
                <X size={20} />
              </button>
            </header>
            {note && (
              <p role="status" className="companion-note">
                {note}
              </p>
            )}
            {mobile || active ? (
              <>
                <div className="companion-grid">
                  {available.map((key) => {
                    const Icon = icons[key];
                    return (
                      <button
                        type="button"
                        key={key}
                        data-mode={key}
                        aria-pressed={key === current}
                        onClick={() => choose(key)}
                      >
                        <Icon size={24} />
                        <span>{labels[key]}</span>
                      </button>
                    );
                  })}
                </div>
                <p className="companion-note">副屏默认只读，桌内配乐在本机静音。退出可回到聊天。</p>
              </>
            ) : (
              <Suspense fallback={<p role="status">正在准备配对码…</p>}>
                <PairPanel modes={available} close={() => pick(false)} />
              </Suspense>
            )}
          </dialog>,
          document.body,
        )}
    </>
  );
}
