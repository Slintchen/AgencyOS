import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
} from "react";
import { Check, ChevronRight } from "lucide-react";
import { place, step, type MenuItem } from "./menu";

type Box = { left: number; top: number; right: number; bottom: number };

/**
 * A right-click menu at `at`, in the coordinates of its own window. It takes the focus and
 * closes on a choice, Escape, Tab or a click or wheel elsewhere; a choice, Escape and Tab
 * give the focus back to where it was.
 */
export function ContextMenu({
  label,
  title,
  at,
  items,
  close,
}: {
  label: string;
  title?: string;
  at: { x: number; y: number };
  items: MenuItem[];
  close: () => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const back = useRef<HTMLElement | null>(null);
  const done = useRef(close);
  useLayoutEffect(() => {
    done.current = close;
  });
  useEffect(() => {
    const doc = root.current!.ownerDocument,
      win = doc.defaultView;
    const outside = (e: Event) => {
      if (!root.current?.contains(e.target as Node)) done.current();
    };
    const leave = () => done.current();
    doc.addEventListener("pointerdown", outside, true);
    doc.addEventListener("wheel", outside, true);
    win?.addEventListener("blur", leave);
    win?.addEventListener("resize", leave);
    return () => {
      doc.removeEventListener("pointerdown", outside, true);
      doc.removeEventListener("wheel", outside, true);
      win?.removeEventListener("blur", leave);
      win?.removeEventListener("resize", leave);
    };
  }, []);
  function finish(restore: boolean) {
    done.current();
    if (restore) back.current?.focus?.();
  }
  return (
    <div ref={root} className="tm-menu-layer" onContextMenu={(e) => e.preventDefault()}>
      <MenuList
        label={label}
        title={title}
        items={items}
        anchor={{ left: at.x, right: at.x, top: at.y, bottom: at.y }}
        focus
        finish={finish}
        opened={(before) => {
          // Not the menu's own line: development mode runs this twice.
          if (before && !before.closest(".tm-menu-layer")) back.current = before as HTMLElement;
        }}
      />
    </div>
  );
}

function MenuList({
  label,
  title,
  items,
  anchor,
  focus,
  finish,
  leave,
  opened,
}: {
  label: string;
  title?: string;
  items: MenuItem[];
  anchor: Box;
  /** Focus the first line on opening, as when opened from the keyboard. */
  focus: boolean;
  finish: (restore: boolean) => void;
  /** Closes this submenu and puts the focus back on its line. */
  leave?: () => void;
  /** Told where the focus was before the menu took it. */
  opened?: (before: Element | null) => void;
}) {
  const list = useRef<HTMLDivElement>(null);
  const lines = useRef<(HTMLButtonElement | null)[]>([]);
  const timer = useRef(0);
  const [active, setActive] = useState(() => step(items, -1, 1));
  const [open, setOpen] = useState<{ i: number; anchor: Box; focus: boolean }>();
  useLayoutEffect(() => {
    const el = list.current!,
      win = el.ownerDocument.defaultView!;
    const { left, top } = place(
      anchor,
      { width: el.offsetWidth, height: el.offsetHeight },
      { width: win.innerWidth, height: win.innerHeight },
    );
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
    opened?.(el.ownerDocument.activeElement);
    if (focus) lines.current[active]?.focus();
    // Placed once, where it opened; the lines may change while it is open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => () => clearTimeout(timer.current), []);
  function move(i: number) {
    if (i < 0) return;
    setActive(i);
    lines.current[i]?.focus();
  }
  function expand(i: number, keyboard: boolean) {
    const el = lines.current[i];
    if (!el) return;
    const r = el.getBoundingClientRect();
    setOpen({
      i,
      anchor: { left: r.left, right: r.right, top: r.top - 5, bottom: r.bottom + 5 },
      focus: keyboard,
    });
  }
  function hover(i: number) {
    clearTimeout(timer.current);
    const item = items[i];
    if (item === "-" || item.disabled) return;
    setActive(i);
    lines.current[i]?.focus({ preventScroll: true });
    if (open?.i === i) return;
    // A short wait lets the pointer cross other lines on its way into an open submenu.
    timer.current = window.setTimeout(
      () => (item.items ? expand(i, false) : setOpen(undefined)),
      open ? 160 : 60,
    );
  }
  function choose(i: number, keyboard: boolean) {
    const item = items[i];
    if (item === "-" || item.disabled) return;
    clearTimeout(timer.current);
    if (item.items) return expand(i, keyboard);
    finish(true);
    item.run?.();
  }
  function key(e: KeyboardEvent) {
    const item = items[active];
    switch (e.key) {
      case "ArrowDown":
      case "ArrowUp":
        move(step(items, active, e.key === "ArrowDown" ? 1 : -1));
        break;
      case "Home":
        move(step(items, -1, 1));
        break;
      case "End":
        move(step(items, items.length, -1));
        break;
      case "ArrowRight":
        if (item !== "-" && item?.items && !item.disabled) expand(active, true);
        break;
      case "ArrowLeft":
        leave?.();
        break;
      case "Escape":
        if (leave) leave();
        else finish(true);
        break;
      case "Tab":
        finish(true);
        break;
      default:
        return;
    }
    e.preventDefault();
    e.stopPropagation();
  }
  return (
    <div ref={list} role="menu" aria-label={label} className="tm-menu" onKeyDown={key}>
      {title && (
        <div className="tm-menu-title" aria-hidden="true">
          {title}
        </div>
      )}
      {items.map((item, i) =>
        item === "-" ? (
          <div key={i} role="separator" />
        ) : (
          <div key={i} role="none" onPointerEnter={() => hover(i)}>
            <button
              ref={(el) => {
                lines.current[i] = el;
              }}
              type="button"
              role={item.checked === undefined ? "menuitem" : "menuitemcheckbox"}
              aria-checked={item.checked}
              aria-haspopup={item.items ? "menu" : undefined}
              aria-expanded={item.items ? open?.i === i : undefined}
              disabled={item.disabled}
              tabIndex={i === active ? 0 : -1}
              onClick={(e) => choose(i, e.detail === 0)}
            >
              <span className="tm-menu-mark" aria-hidden="true">
                {item.checked && <Check />}
              </span>
              {item.swatch && (
                <i
                  className="tm-menu-swatch"
                  aria-hidden="true"
                  style={{ "--spawn": item.swatch } as CSSProperties}
                />
              )}
              <span className="tm-menu-label">{item.label}</span>
              {item.hint && <small>{item.hint}</small>}
              {item.items && <ChevronRight className="tm-menu-more" aria-hidden="true" />}
            </button>
            {item.items && open?.i === i && (
              <MenuList
                label={item.label}
                items={item.items}
                anchor={open.anchor}
                focus={open.focus}
                finish={finish}
                leave={() => {
                  setOpen(undefined);
                  lines.current[i]?.focus();
                }}
              />
            )}
          </div>
        ),
      )}
    </div>
  );
}
