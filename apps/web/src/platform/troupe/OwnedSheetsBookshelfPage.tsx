import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import {
  ArrowUpRight,
  BookOpen,
  Crown,
  RefreshCw,
  ScrollText,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import { dateTime, isCurrentSession, sessionGeneration } from "../../api";
import { usePlatform } from "../PlatformProvider";
import { listMyCustomSheets } from "./api";
import { CustomSheetRenderer } from "./CustomSheetRenderer";
import { isCustomTroupeModule, type OwnedBookshelfSheet } from "./types";
import "./troupe-hub.css";

const STATUS_LABELS: Record<OwnedBookshelfSheet["tableStatus"], string> = {
  recruiting: "招募中",
  active: "进行中",
  settling: "结算中",
  ended: "已结束",
};

function coverToneIndex(tableId: string): number {
  let hash = 0;
  for (let i = 0; i < tableId.length; i++) {
    hash = (hash * 31 + tableId.charCodeAt(i)) >>> 0;
  }
  return hash % 5;
}

function chunkRows<T>(items: readonly T[], perShelf: number): T[][] {
  const rows: T[][] = [];
  for (let i = 0; i < items.length; i += perShelf) {
    rows.push(items.slice(i, i + perShelf));
  }
  return rows;
}

export function OwnedSheetsBookshelfPage() {
  const { moduleId = "dice-chat" } = useParams();
  const { moduleById, loading: modulesLoading } = usePlatform();
  const mod = moduleById(moduleId);
  const supported = isCustomTroupeModule(mod);

  const [sheets, setSheets] = useState<OwnedBookshelfSheet[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "recruiting" | "ended">(
    "all",
  );
  const [selected, setSelected] = useState<OwnedBookshelfSheet | null>(null);
  const [failedPortraits, setFailedPortraits] = useState<Record<string, boolean>>({});
  const reqSeqRef = useRef(0);

  const load = useCallback(async () => {
    if (!supported) {
      setLoading(false);
      return;
    }
    const gen = sessionGeneration();
    const seq = ++reqSeqRef.current;
    setLoading(true);
    setError("");
    try {
      const list = await listMyCustomSheets();
      if (!isCurrentSession(gen) || reqSeqRef.current !== seq) return;
      setSheets(list);
      setFailedPortraits({});
      setSelected((prev) =>
        prev ? (list.find((item) => item.tableId === prev.tableId) ?? null) : null,
      );
    } catch (e) {
      if (!isCurrentSession(gen) || reqSeqRef.current !== seq) return;
      setError((e as Error).message);
    } finally {
      if (isCurrentSession(gen) && reqSeqRef.current === seq) {
        setLoading(false);
      }
    }
  }, [supported]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!selected) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSelected(null);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [selected]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return sheets.filter((s) => {
      if (statusFilter !== "all") {
        if (statusFilter === "active" && s.tableStatus !== "active" && s.tableStatus !== "settling")
          return false;
        if (statusFilter === "recruiting" && s.tableStatus !== "recruiting") return false;
        if (statusFilter === "ended" && s.tableStatus !== "ended") return false;
      }
      if (!q) return true;
      return s.tableTitle.toLowerCase().includes(q) || s.characterName.toLowerCase().includes(q);
    });
  }, [sheets, query, statusFilter]);

  const shelves = useMemo(() => chunkRows(filtered, 4), [filtered]);

  if (modulesLoading && !mod) {
    return <div className="p-empty">正在读取模块信息…</div>;
  }

  if (!supported) {
    return (
      <div className="p-empty">
        <h3>当前模块不支持角色卡书架</h3>
        <p>该模块未声明自定义通用团能力，请通过通用角色卡列表查看。</p>
        <Link
          className="p-btn primary"
          to={`/workspace/modules/${encodeURIComponent(moduleId)}/tables`}
        >
          返回桌列表
        </Link>
      </div>
    );
  }

  return (
    <div className="trp-hub">
      <div className="p-head">
        <div>
          <h1>
            <BookOpen size={22} style={{ verticalAlign: "middle", marginRight: 8 }} />
            已持有角色卡
          </h1>
          <p>
            按书架珍藏你在通用团各桌建立的全部角色卡；有立绘时以立绘为封面，无立绘时自动装帧默认封面并印上所属团标题。
          </p>
        </div>
        <div className="p-actions">
          <Link className="p-btn" to={`/workspace/modules/${encodeURIComponent(moduleId)}/tables`}>
            浏览桌列表
          </Link>
          <button type="button" className="p-btn" disabled={loading} onClick={() => void load()}>
            <RefreshCw size={15} />
            刷新书架
          </button>
        </div>
      </div>

      {error && <div className="p-alert error">{error}</div>}

      <section className="px-panel">
        <div className="trp-shelf-toolbar">
          <div className="trp-shelf-filters" role="group" aria-label="按团状态筛选">
            {(
              [
                ["all", `全部 (${sheets.length})`],
                [
                  "active",
                  `进行中 (${sheets.filter((s) => s.tableStatus === "active" || s.tableStatus === "settling").length})`,
                ],
                [
                  "recruiting",
                  `招募中 (${sheets.filter((s) => s.tableStatus === "recruiting").length})`,
                ],
                ["ended", `已结束 (${sheets.filter((s) => s.tableStatus === "ended").length})`],
              ] as const
            ).map(([val, label]) => (
              <button
                key={val}
                type="button"
                className={`p-btn small ${statusFilter === val ? "primary" : ""}`}
                onClick={() => setStatusFilter(val)}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="trp-shelf-search" style={{ position: "relative" }}>
            <Search
              size={14}
              style={{
                position: "absolute",
                left: 10,
                top: "50%",
                transform: "translateY(-50%)",
                color: "var(--p-subtle)",
                pointerEvents: "none",
              }}
            />
            <input
              type="search"
              className="p-input"
              style={{ paddingLeft: 32 }}
              placeholder="搜索所属团名或角色名…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
        </div>
      </section>

      {loading && !sheets.length ? (
        <div className="p-empty">正在整理你的角色卡书架…</div>
      ) : filtered.length === 0 ? (
        <div className="p-empty">
          <h3>{sheets.length === 0 ? "书架上还没有角色卡" : "没有匹配的角色卡"}</h3>
          <p>
            {sheets.length === 0
              ? "加入或发起一张通用团桌，并保存你的角色卡后，它就会自动陈列在这座书架上。"
              : "试试清空搜索词或切换其他状态筛选。"}
          </p>
          {sheets.length === 0 && (
            <Link
              className="p-btn primary"
              to={`/workspace/modules/${encodeURIComponent(moduleId)}/tables`}
            >
              前往桌列表
            </Link>
          )}
        </div>
      ) : (
        <div className="trp-bookshelf-case" aria-label="已持有角色卡书架">
          {shelves.map((row, rowIndex) => (
            <div key={rowIndex} className="trp-shelf-tier">
              <div className="trp-shelf-books">
                {row.map((sheet) => {
                  const showPortrait = Boolean(
                    sheet.portraitUrl && !failedPortraits[sheet.tableId],
                  );
                  const tone = coverToneIndex(sheet.tableId);
                  return (
                    <button
                      key={sheet.tableId}
                      type="button"
                      className="trp-book"
                      aria-label={`${sheet.tableTitle} — ${sheet.characterName}`}
                      onClick={() => setSelected(sheet)}
                    >
                      <div className="trp-book-top-badges">
                        <span
                          className={`trp-book-pill ${
                            sheet.tableStatus === "active"
                              ? "is-active"
                              : sheet.tableStatus === "recruiting"
                                ? "is-recruiting"
                                : ""
                          }`}
                        >
                          {STATUS_LABELS[sheet.tableStatus]}
                        </span>
                        {sheet.isHost && (
                          <span className="trp-book-pill is-host" title="你是该桌的桌级 GM">
                            <Crown size={11} />
                            桌级GM
                          </span>
                        )}
                      </div>

                      {showPortrait ? (
                        <>
                          <img
                            className="trp-book-img"
                            src={sheet.portraitUrl!}
                            alt={`${sheet.characterName} 立绘`}
                            loading="lazy"
                            onError={() =>
                              setFailedPortraits((prev) => ({ ...prev, [sheet.tableId]: true }))
                            }
                          />
                          <div className="trp-book-portrait-overlay">
                            <h3 className="trp-book-title" title={sheet.tableTitle}>
                              {sheet.tableTitle}
                            </h3>
                            <span className="trp-book-char" title={sheet.characterName}>
                              {sheet.characterName}
                            </span>
                          </div>
                        </>
                      ) : (
                        <div className={`trp-book-default tone-${tone}`}>
                          <div className="trp-book-default-frame">
                            <span className="trp-book-emblem" aria-hidden="true">
                              <ScrollText size={20} />
                            </span>
                            <h3 className="trp-book-title" title={sheet.tableTitle}>
                              {sheet.tableTitle}
                            </h3>
                            <span className="trp-book-char" title={sheet.characterName}>
                              {sheet.characterName}
                            </span>
                            {sheet.summaryStats.length > 0 && (
                              <div className="trp-book-stats">
                                {sheet.summaryStats.slice(0, 2).map((st, idx) => (
                                  <span key={idx} className="trp-book-stat-chip">
                                    {st.label} {st.value}
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>
              <div className="trp-shelf-plank" aria-hidden="true" />
            </div>
          ))}
        </div>
      )}

      {selected && (
        <div
          className="trp-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={`角色卡详情：${selected.characterName}`}
          onClick={(e) => {
            if (e.target === e.currentTarget) setSelected(null);
          }}
        >
          <div className="trp-modal">
            <div className="trp-modal-head">
              <div>
                <h2 style={{ margin: 0, fontSize: 18 }}>
                  {selected.characterName}
                  <span className="p-badge" style={{ marginLeft: 8, verticalAlign: "middle" }}>
                    {STATUS_LABELS[selected.tableStatus]}
                  </span>
                </h2>
                <div style={{ fontSize: 12, color: "var(--p-subtle)", marginTop: 4 }}>
                  所属团：<strong>{selected.tableTitle}</strong> · 最近更新{" "}
                  {dateTime(selected.updatedAt)}
                </div>
              </div>
              <div className="p-actions">
                <Link
                  className="p-btn primary small"
                  to={`/workspace/tables/${encodeURIComponent(selected.tableId)}`}
                >
                  进入该桌
                  <ArrowUpRight size={14} />
                </Link>
                <button
                  type="button"
                  className="p-btn small"
                  aria-label="关闭预览"
                  onClick={() => setSelected(null)}
                >
                  <X size={15} />
                  关闭
                </button>
              </div>
            </div>

            <div className="trp-modal-body">
              {selected.widgets.length === 0 ? (
                <div className="p-empty">
                  <Sparkles size={20} style={{ marginBottom: 8 }} />
                  <p>该桌当前没有可展示的卡面组件，点击右上角「进入该桌」查看详情。</p>
                </div>
              ) : (
                <CustomSheetRenderer
                  widgets={selected.widgets}
                  sheetStyle={selected.sheetStyle}
                  backgroundImage={selected.backgroundImage}
                  backgroundMode={selected.backgroundMode}
                  widgetBgColor={selected.widgetBgColor}
                  widgetOpacity={selected.widgetOpacity}
                  values={selected.values}
                  onChange={() => {}}
                  role={{ isOwner: true, isHost: selected.isHost, canSeeSecrets: selected.isHost }}
                  readOnly
                />
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default OwnedSheetsBookshelfPage;
