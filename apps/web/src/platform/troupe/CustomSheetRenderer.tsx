import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Dices, Image as ImageIcon, Link2, Minus, Plus, Trash2, Upload, X } from "lucide-react";
import {
  CANVAS_BASE_WIDTH,
  canvasItemStyle,
  CELL_GAP,
  maxBottomY,
  normalizeLayout,
  resolveWidgetFramed,
  UNIT_Y,
} from "./layout";
import {
  defaultValueForWidget,
  previewRollExpression,
  resolveSheetBackgroundStyle,
  resolveWidgetSurfaceStyle,
  type BackgroundMode,
  type CustomWidget,
  type SheetStyle,
} from "./types";

async function compressPortraitFile(file: File): Promise<string> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(new Error("读取图片失败"));
    reader.readAsDataURL(file);
  });
  return await new Promise<string>((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const maxSide = 720;
      const scale = Math.min(1, maxSide / Math.max(img.width || 1, img.height || 1));
      const w = Math.max(1, Math.round(img.width * scale));
      const h = Math.max(1, Math.round(img.height * scale));
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        resolve(dataUrl);
        return;
      }
      ctx.drawImage(img, 0, 0, w, h);
      const webp = canvas.toDataURL("image/webp", 0.84);
      if (webp.startsWith("data:image/webp") && webp.length <= 400_000) {
        resolve(webp);
        return;
      }
      const jpeg = canvas.toDataURL("image/jpeg", 0.82);
      resolve(jpeg.length <= 400_000 ? jpeg : canvas.toDataURL("image/jpeg", 0.65));
    };
    img.onerror = () => reject(new Error("无法解析该图片文件"));
    img.src = dataUrl;
  });
}

function PortraitField({
  w,
  src,
  editable,
  designMode,
  secretBadge,
  onChange,
}: {
  w: CustomWidget;
  src: string;
  editable: boolean;
  designMode: boolean;
  secretBadge: ReactNode;
  onChange: (next: string) => void;
}) {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [urlOpen, setUrlOpen] = useState(false);
  const [urlDraft, setUrlDraft] = useState(src.startsWith("http") ? src : "");
  const [uploadErr, setUploadErr] = useState("");
  const fit = w.imageFit === "cover" ? "cover" : "contain";

  async function handleFile(file: File | undefined) {
    if (!file) return;
    setUploadErr("");
    try {
      const compressed = await compressPortraitFile(file);
      onChange(compressed);
      setUrlOpen(false);
    } catch (e) {
      setUploadErr((e as Error).message);
    }
  }

  return (
    <div className="px-portrait-card">
      {w.label && (
        <div className="px-portrait-header">
          <span>
            {w.label} {secretBadge}
          </span>
        </div>
      )}
      <div
        className={`px-portrait-stage ${src ? "has-image" : ""} ${editable && !designMode ? "is-interactive" : ""}`}
        onClick={() => {
          if (editable && !designMode && !src && !urlOpen) {
            fileRef.current?.click();
          }
        }}
      >
        {src ? (
          <img
            src={src}
            alt={w.label || "角色立绘"}
            className="px-portrait-img"
            style={{ objectFit: fit }}
          />
        ) : (
          <div className="px-portrait-placeholder">
            <ImageIcon size={26} />
            <span>{editable && !designMode ? "点击上传立绘" : "角色立绘"}</span>
          </div>
        )}

        {/* Overlay controls inside the stage — occupies 0px outside so edit & live match 1:1 */}
        {editable && !designMode && (
          <div
            className={`px-portrait-overlay ${urlOpen ? "is-open" : ""}`}
            onClick={(e) => e.stopPropagation()}
          >
            {urlOpen ? (
              <div className="px-portrait-url-row">
                <input
                  type="url"
                  className="p-input"
                  placeholder="https://example.com/art.png"
                  value={urlDraft}
                  onChange={(e) => setUrlDraft(e.target.value)}
                />
                <button
                  type="button"
                  className="p-btn primary small"
                  onClick={() => {
                    onChange(urlDraft.trim());
                    setUrlOpen(false);
                  }}
                >
                  应用
                </button>
                <button
                  type="button"
                  className="p-btn small"
                  aria-label="取消"
                  onClick={() => setUrlOpen(false)}
                >
                  <X size={12} />
                </button>
              </div>
            ) : (
              <div className="px-portrait-toolbar">
                <button
                  type="button"
                  className="p-btn small"
                  onClick={() => fileRef.current?.click()}
                >
                  <Upload size={12} />
                  {src ? "换图" : "上传"}
                </button>
                <button
                  type="button"
                  className="p-btn small"
                  onClick={() => {
                    setUrlDraft(src.startsWith("http") ? src : "");
                    setUrlOpen(true);
                  }}
                >
                  <Link2 size={12} />
                  链接
                </button>
                {src && (
                  <button type="button" className="p-btn danger small" onClick={() => onChange("")}>
                    <X size={12} />
                    清除
                  </button>
                )}
              </div>
            )}
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              style={{ display: "none" }}
              onChange={(e) => {
                void handleFile(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
          </div>
        )}
      </div>
      {uploadErr && <small style={{ color: "var(--p-danger)" }}>{uploadErr}</small>}
      {w.hint && <small className="px-field-hint">{w.hint}</small>}
    </div>
  );
}

export function CustomSheetRenderer({
  widgets,
  sheetStyle = "paper",
  backgroundImage = null,
  backgroundMode = "cover",
  widgetBgColor = null,
  widgetOpacity = 100,
  defaultDie = 100,
  values,
  onChange,
  role,
  readOnly = false,
  designMode = false,
  canRoll = false,
  rollingWidgetId = null,
  onRollWidget,
}: {
  widgets: CustomWidget[];
  /** Visual framing preset: "paper" (Style A: clean paper) or "cards" (Style B: pixel card modules). */
  sheetStyle?: SheetStyle;
  /** Optional canvas background image URL or raster data URI. */
  backgroundImage?: string | null;
  /** Background image sizing/repeating mode: "cover" (crop), "stretch", or "tile". */
  backgroundMode?: BackgroundMode;
  /** Optional uniform hex background color for all sheet widgets (null follows theme). */
  widgetBgColor?: string | null;
  /** Uniform widget background opacity percentage (0..100, default 100). */
  widgetOpacity?: number;
  /** Table's default die sides (1..1000), displayed on `ra` check dice widgets. */
  defaultDie?: number;
  values: Record<string, unknown>;
  onChange: (key: string, value: unknown) => void;
  /** Viewer's relationship to this sheet (used to enforce `see` and `edit`). */
  role: { isOwner: boolean; isHost: boolean; canSeeSecrets: boolean };
  readOnly?: boolean;
  /** True only when rendering an individual block's content inside the builder artboard. */
  designMode?: boolean;
  canRoll?: boolean;
  rollingWidgetId?: string | null;
  onRollWidget?: (widget: CustomWidget) => void;
}) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [hostWidth, setHostWidth] = useState<number>(CANVAS_BASE_WIDTH);

  useEffect(() => {
    if (designMode) return;
    const el = hostRef.current;
    if (!el) return;
    const update = () => {
      const w = el.clientWidth;
      if (w > 0) setHostWidth(w);
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [designMode]);

  const visibleWidgets = useMemo(() => {
    const normalized = normalizeLayout(widgets);
    return normalized.filter((w) => {
      if (w.see === "hosts") return role.isHost || role.canSeeSecrets;
      if (w.see === "owner") return role.isOwner || role.isHost || role.canSeeSecrets;
      return true;
    });
  }, [widgets, role.isOwner, role.isHost, role.canSeeSecrets]);

  function canEditWidget(w: CustomWidget) {
    if (readOnly) return false;
    if (w.edit === "host") return role.isHost;
    if (w.edit === "both") return role.isOwner || role.isHost;
    return role.isOwner || role.isHost;
  }

  function renderWidgetContent(w: (typeof visibleWidgets)[number]) {
    const val = Object.hasOwn(values, w.key) ? values[w.key] : defaultValueForWidget(w);
    const editable = canEditWidget(w);
    const boxHeightPx = Math.max(UNIT_Y, w.h * UNIT_Y - CELL_GAP);
    const secretBadge =
      w.see === "hosts" ? (
        <span className="p-badge danger" style={{ fontSize: 10 }}>
          仅主持
        </span>
      ) : w.see === "owner" ? (
        <span className="p-badge warn" style={{ fontSize: 10 }}>
          私密
        </span>
      ) : null;

    if (w.kind === "heading") {
      return <div className="px-heading-banner">{w.label || "分区标题"}</div>;
    }

    if (w.kind === "divider") {
      return (
        <div className="px-divider-wrap">
          <div className="px-divider-line" />
        </div>
      );
    }

    if (w.kind === "spacer") {
      return designMode ? (
        <div className="px-spacer-preview">
          <span>空白留白 · {boxHeightPx}px</span>
        </div>
      ) : (
        <div className="px-spacer-live" aria-hidden="true" />
      );
    }

    if (w.kind === "portrait") {
      const src = typeof val === "string" ? val : "";
      return (
        <PortraitField
          w={w}
          src={src}
          editable={editable}
          designMode={designMode}
          secretBadge={secretBadge}
          onChange={(next) => onChange(w.key, next)}
        />
      );
    }

    if (w.kind === "note") {
      return (
        <div className="px-note-box px-fill-box">
          {w.label && (
            <div style={{ fontWeight: 700, marginBottom: 4, color: "var(--p-ink)" }}>
              {w.label} {secretBadge}
            </div>
          )}
          {w.noteText || "（未填写说明文字）"}
        </div>
      );
    }

    if (w.kind === "dice") {
      const resolvedExpr = previewRollExpression(
        w.expression || `1d${defaultDie}`,
        values,
        defaultDie,
      );
      const isRolling = rollingWidgetId === w.id;
      return (
        <div className="p-field px-compact-field">
          <button
            type="button"
            className="p-btn primary px-dice-btn"
            disabled={!canRoll || !!rollingWidgetId}
            title={w.hint || `掷骰：${resolvedExpr}`}
            onClick={() => onRollWidget?.(w)}
          >
            <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
              <Dices size={15} />
              {isRolling ? "掷骰中…" : w.label || "快捷掷骰"}
            </span>
            <span className="p-badge" style={{ fontSize: 11 }}>
              {resolvedExpr}
            </span>
          </button>
          {w.hint && <small className="px-field-hint">{w.hint}</small>}
        </div>
      );
    }

    if (w.kind === "text") {
      return (
        <div className="p-field px-compact-field">
          <label style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <span>{w.label || w.key}</span>
            {secretBadge}
          </label>
          <input
            type="text"
            className="p-input"
            value={typeof val === "string" ? val : ""}
            disabled={!editable}
            onChange={(e) => onChange(w.key, e.target.value)}
          />
          {w.hint && <small className="px-field-hint">{w.hint}</small>}
        </div>
      );
    }

    if (w.kind === "textarea") {
      return (
        <div className="p-field px-fill-field">
          <label style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <span>{w.label || w.key}</span>
            {secretBadge}
          </label>
          <textarea
            className="p-textarea px-fill-textarea"
            value={typeof val === "string" ? val : ""}
            disabled={!editable}
            onChange={(e) => onChange(w.key, e.target.value)}
          />
          {w.hint && <small className="px-field-hint">{w.hint}</small>}
        </div>
      );
    }

    if (w.kind === "number") {
      const numStr = val === "" || val === null || val === undefined ? "" : String(val);
      return (
        <div className="p-field px-compact-field">
          <label style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <span>{w.label || w.key}</span>
            {secretBadge}
          </label>
          <input
            type="number"
            className="p-input"
            min={w.min ?? undefined}
            max={w.max ?? undefined}
            value={numStr}
            disabled={!editable}
            onChange={(e) => onChange(w.key, e.target.value === "" ? "" : Number(e.target.value))}
          />
          {w.hint && <small className="px-field-hint">{w.hint}</small>}
        </div>
      );
    }

    if (w.kind === "resource") {
      const rec =
        val && typeof val === "object" && !Array.isArray(val)
          ? (val as { current?: unknown; max?: unknown })
          : { current: 10, max: 10 };
      const curNum = Number(rec.current ?? 0);
      const maxNum = Math.max(1, Number(rec.max ?? 1));
      const pct = Math.max(0, Math.min(100, (curNum / maxNum) * 100));
      return (
        <div className="p-field px-compact-field">
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              flexWrap: "wrap",
              gap: 4,
            }}
          >
            <span style={{ fontSize: 13, fontWeight: 700 }}>
              {w.label || w.key} {secretBadge}
            </span>
            <span style={{ fontSize: 12, fontWeight: 700, color: "var(--p-muted)" }}>
              {String(rec.current ?? 0)} / {String(rec.max ?? 0)}
            </span>
          </div>
          <div className="px-bar-track">
            <div className={`px-bar-fill ${w.color ?? "red"}`} style={{ width: `${pct}%` }} />
          </div>
          <div className="px-resource-controls">
            {editable && (
              <button
                type="button"
                className="p-btn small"
                aria-label="减 1"
                onClick={() =>
                  onChange(w.key, {
                    current: Math.max(w.min ?? 0, curNum - 1),
                    max: rec.max ?? maxNum,
                  })
                }
              >
                <Minus size={12} />
              </button>
            )}
            <input
              type="number"
              className="p-input"
              aria-label={`${w.label} 当前`}
              value={rec.current === "" || rec.current === undefined ? "" : String(rec.current)}
              disabled={!editable}
              onChange={(e) =>
                onChange(w.key, {
                  current: e.target.value === "" ? "" : Number(e.target.value),
                  max: rec.max,
                })
              }
            />
            <span>/</span>
            <input
              type="number"
              className="p-input"
              aria-label={`${w.label} 上限`}
              value={rec.max === "" || rec.max === undefined ? "" : String(rec.max)}
              disabled={!editable}
              onChange={(e) =>
                onChange(w.key, {
                  current: rec.current,
                  max: e.target.value === "" ? "" : Number(e.target.value),
                })
              }
            />
            {editable && (
              <button
                type="button"
                className="p-btn small"
                aria-label="加 1"
                onClick={() =>
                  onChange(w.key, {
                    current: Math.min(maxNum, curNum + 1),
                    max: rec.max ?? maxNum,
                  })
                }
              >
                <Plus size={12} />
              </button>
            )}
          </div>
          {w.hint && <small className="px-field-hint">{w.hint}</small>}
        </div>
      );
    }

    if (w.kind === "dots") {
      const total = Math.max(1, Math.min(12, Math.trunc(w.max ?? 5)));
      const filled = Math.max(0, Math.min(total, Math.trunc(Number(val ?? 0))));
      return (
        <div className="p-field px-compact-field">
          <span style={{ fontSize: 13, fontWeight: 700 }}>
            {w.label || w.key}（{filled}/{total}）{secretBadge}
          </span>
          <div className="px-dots-row">
            {Array.from({ length: total }, (_, idx) => {
              const pos = idx + 1;
              const isFilled = pos <= filled;
              return (
                <button
                  key={pos}
                  type="button"
                  className={`px-dot-btn ${isFilled ? "filled" : ""}`}
                  disabled={!editable}
                  aria-label={`${w.label} 第 ${pos} 格`}
                  onClick={() => onChange(w.key, pos === filled ? pos - 1 : pos)}
                />
              );
            })}
          </div>
          {w.hint && <small className="px-field-hint">{w.hint}</small>}
        </div>
      );
    }

    if (w.kind === "select") {
      const opts = w.options?.length ? w.options : ["选项一", "选项二"];
      return (
        <div className="p-field px-compact-field">
          <label style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <span>{w.label || w.key}</span>
            {secretBadge}
          </label>
          <select
            className="p-select"
            value={typeof val === "string" ? val : opts[0]}
            disabled={!editable}
            onChange={(e) => onChange(w.key, e.target.value)}
          >
            {opts.map((opt) => (
              <option key={opt} value={opt}>
                {opt}
              </option>
            ))}
          </select>
          {w.hint && <small className="px-field-hint">{w.hint}</small>}
        </div>
      );
    }

    if (w.kind === "checkbox") {
      return (
        <div className="p-field px-compact-field">
          <label
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 8,
              cursor: editable ? "pointer" : "default",
            }}
          >
            <input
              type="checkbox"
              checked={Boolean(val)}
              disabled={!editable}
              onChange={(e) => onChange(w.key, e.target.checked)}
            />
            <span>
              {w.label || w.key} {secretBadge}
            </span>
          </label>
          {w.hint && <small className="px-field-hint">{w.hint}</small>}
        </div>
      );
    }

    // `list` widget
    const cols = w.columns?.length ? w.columns : ["名称", "数量", "说明"];
    const rows = Array.isArray(val) ? (val as Record<string, string>[]) : [];
    return (
      <div className="p-field px-fill-field">
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 8,
            flexShrink: 0,
          }}
        >
          <span style={{ fontSize: 13, fontWeight: 700 }}>
            {w.label || w.key}（{rows.length}）{secretBadge}
          </span>
          {editable && (
            <button
              type="button"
              className="p-btn small"
              onClick={() => {
                const fresh: Record<string, string> = {};
                for (const c of cols) fresh[c] = "";
                onChange(w.key, [...rows, fresh]);
              }}
            >
              <Plus size={13} />
              新增一行
            </button>
          )}
        </div>
        {rows.length === 0 ? (
          <div className="px-note-box px-fill-box">暂无条目。</div>
        ) : (
          <div style={{ overflow: "auto", flex: "1 1 auto", minHeight: 0 }}>
            <table className="p-list-table">
              <thead>
                <tr>
                  {cols.map((c) => (
                    <th key={c}>{c}</th>
                  ))}
                  {editable && <th style={{ width: 52 }}>操作</th>}
                </tr>
              </thead>
              <tbody>
                {rows.map((row, rIdx) => (
                  <tr key={rIdx}>
                    {cols.map((c) => (
                      <td key={c}>
                        <input
                          type="text"
                          className="p-input"
                          style={{ padding: "4px 6px" }}
                          value={typeof row?.[c] === "string" ? row[c] : String(row?.[c] ?? "")}
                          disabled={!editable}
                          onChange={(e) => {
                            const next = rows.map((r, i) =>
                              i === rIdx ? { ...r, [c]: e.target.value } : r,
                            );
                            onChange(w.key, next);
                          }}
                        />
                      </td>
                    ))}
                    {editable && (
                      <td>
                        <button
                          type="button"
                          className="p-btn danger small"
                          aria-label="删除行"
                          onClick={() =>
                            onChange(
                              w.key,
                              rows.filter((_, i) => i !== rIdx),
                            )
                          }
                        >
                          <Trash2 size={13} />
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {w.hint && <small className="px-field-hint">{w.hint}</small>}
      </div>
    );
  }

  function renderWidgetShell(w: (typeof visibleWidgets)[number]) {
    const framed = resolveWidgetFramed(w, sheetStyle);
    const noSurface = w.kind === "spacer" || w.kind === "divider";
    return (
      <div
        className={`px-widget-shell ${framed ? "is-framed" : "is-plain"} ${noSurface ? "is-no-surface" : ""}`}
      >
        {renderWidgetContent(w)}
      </div>
    );
  }

  if (!visibleWidgets.length) {
    return <div className="p-empty">当前样板尚未放置任何可见组件。</div>;
  }

  // Single-widget artboard preview renders the exact same `.px-widget-shell` directly inside the builder's block.
  if (designMode && visibleWidgets.length === 1) {
    return renderWidgetShell(visibleWidgets[0]);
  }

  const canvasHeightPx = Math.max(120, maxBottomY(visibleWidgets) * UNIT_Y + CELL_GAP);
  const scale = hostWidth > 0 ? Math.min(1, hostWidth / CANVAS_BASE_WIDTH) : 1;
  const bgStyle = resolveSheetBackgroundStyle(backgroundImage, backgroundMode);
  const hasBg = Boolean(bgStyle.backgroundImage);
  const widgetSurface = resolveWidgetSurfaceStyle(widgetBgColor, widgetOpacity);

  return (
    <div ref={hostRef} className="px-sheet-paper-host">
      <div
        className="px-sheet-paper-viewport"
        style={{
          width: `${Math.round(CANVAS_BASE_WIDTH * scale)}px`,
          height: `${Math.round(canvasHeightPx * scale)}px`,
        }}
      >
        <div
          className={`px-canvas-live ${hasBg ? "has-bg" : ""} ${widgetSurface.customized ? "has-widget-style" : ""} ${widgetSurface.hasCustomInk ? "has-widget-ink" : ""}`}
          style={{
            width: `${CANVAS_BASE_WIDTH}px`,
            height: `${canvasHeightPx}px`,
            transform: scale < 1 ? `scale(${scale})` : undefined,
            transformOrigin: "top left",
            ...bgStyle,
            ...widgetSurface.vars,
          }}
        >
          {visibleWidgets.map((w) => (
            <div
              key={w.id}
              className={`px-canvas-item ${w.kind === "spacer" ? "is-spacer" : ""}`}
              style={canvasItemStyle(w)}
            >
              {renderWidgetShell(w)}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
