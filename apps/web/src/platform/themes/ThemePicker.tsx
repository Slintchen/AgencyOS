import { useEffect, useId, useRef, useState } from "react";
import { Palette } from "lucide-react";
import { provides, surfaceTheme } from "./resolve";
import type { ThemeSurface } from "./types";
import { useThemeCatalog, useThemeSelection } from "./useThemes";
import "./theme-picker.css";

const surfaceLabels: Record<ThemeSurface, string> = { home: "首页", hall: "模块大厅" };
const surfaces = ["home", "hall"] as const;

/**
 * The theme switch: lists the installed themes and which surfaces each changes. Picking one
 * changes those surfaces only; the pick is kept in this browser.
 */
export function ThemePicker({
  className = "theme-picker-trigger",
  placement = "below",
}: {
  className?: string;
  /** Open the list above the button (in a page footer, say). */
  placement?: "below" | "above";
}) {
  const catalog = useThemeCatalog();
  const { selection, choose } = useThemeSelection();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panelId = useId();

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      trigger.current?.focus();
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const current = catalog && {
    home: surfaceTheme(catalog, selection, "home").id,
    hall: surfaceTheme(catalog, selection, "hall").id,
  };

  return (
    <div className="theme-picker" ref={root}>
      <button
        ref={trigger}
        type="button"
        className={className}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => setOpen((value) => !value)}
      >
        <Palette size={15} aria-hidden="true" />
        主题
      </button>
      {open && (
        <div
          className="theme-picker-panel"
          data-placement={placement}
          id={panelId}
          role="group"
          aria-label="选择主题"
        >
          <div className="theme-picker-note">
            主题选择保存在当前浏览器。模块卡片和续团卡使用各模块声明的外观。
          </div>
          {!catalog || !current ? (
            <div className="theme-picker-note">正在读取主题…</div>
          ) : (
            <ul className="theme-picker-list">
              {catalog.themes.map((theme) => {
                const covered = surfaces.filter((surface) => provides(theme, surface));
                const active = covered.every((surface) => current[surface] === theme.id);
                return (
                  <li key={theme.id}>
                    <button
                      type="button"
                      className="theme-picker-option"
                      aria-pressed={active}
                      onClick={() => {
                        choose(theme);
                        setOpen(false);
                        trigger.current?.focus();
                      }}
                    >
                      <span className="theme-picker-name">
                        {theme.name}
                        {catalog.default === theme.id && (
                          <span className="theme-default-label"> · 默认</span>
                        )}
                      </span>
                      {theme.description && (
                        <span className="theme-picker-description">{theme.description}</span>
                      )}
                      <span className="theme-picker-tags">
                        {covered.map((surface) => (
                          <span
                            key={surface}
                            className={current[surface] === theme.id ? "is-on" : undefined}
                          >
                            {surfaceLabels[surface]}
                            {current[surface] === theme.id ? " · 使用中" : ""}
                          </span>
                        ))}
                      </span>
                      {!theme.bundled && (
                        <span className="theme-picker-author">
                          {theme.author ? `${theme.author} 制作` : "部署者安装的主题"}
                        </span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
