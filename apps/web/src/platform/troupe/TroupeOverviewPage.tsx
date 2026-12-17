import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import {
  ArrowUpRight,
  BookOpen,
  Crown,
  Dices,
  LayoutDashboard,
  Plus,
  Puzzle,
  RefreshCw,
  ScrollText,
  Sparkles,
  Users,
} from "lucide-react";
import { dateTime, isCurrentSession, sessionGeneration } from "../../api";
import { useAuth } from "../../Auth";
import { usePlatform } from "../PlatformProvider";
import { getTroupeOverview } from "./api";
import { isCustomTroupeModule, type TroupeOverview } from "./types";
import "./troupe-hub.css";

const STATUS_LABELS: Record<string, string> = {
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

export function TroupeOverviewPage() {
  const { moduleId = "dice-chat" } = useParams();
  const { user, meLoaded } = useAuth();
  const canLaunch = meLoaded && !!user?.canLaunch.includes(moduleId);
  const { moduleById, hasCapability, loading: modulesLoading } = usePlatform();
  const mod = moduleById(moduleId);
  const supported = isCustomTroupeModule(mod);

  const [overview, setOverview] = useState<TroupeOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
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
      const data = await getTroupeOverview();
      if (!isCurrentSession(gen) || reqSeqRef.current !== seq) return;
      setOverview(data);
      setFailedPortraits({});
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

  if (modulesLoading && !mod) {
    return <div className="p-empty">正在读取模块信息…</div>;
  }

  if (!supported) {
    return (
      <div className="p-empty">
        <h3>当前模块不支持通用团工作台</h3>
        <p>请通过桌列表进入通用桌界面。</p>
        <Link
          className="p-btn primary"
          to={`/workspace/modules/${encodeURIComponent(moduleId)}/tables`}
        >
          前往桌列表
        </Link>
      </div>
    );
  }

  const encoded = encodeURIComponent(moduleId);
  const tablesHref = `/workspace/modules/${encoded}/tables`;
  const createTableHref = `/workspace/modules/${encoded}/tables?create=1`;
  const bookshelfHref = `/workspace/modules/${encoded}/bookshelf`;
  const templatesHref = `/workspace/modules/${encoded}/templates`;

  // Criticals happen only in checks, so their rate is over checks (all rolls on older servers).
  const judged = overview ? (overview.diceStats.checks ?? overview.diceStats.totalRolls) : 0;
  const critRate =
    overview && judged > 0
      ? `${((overview.diceStats.critSuccess / judged) * 100).toFixed(1)}%`
      : "—";
  const fumbleRate =
    overview && judged > 0 ? `${((overview.diceStats.critFail / judged) * 100).toFixed(1)}%` : "—";

  return (
    <div className="trp-hub">
      <section className="trp-hero">
        <div className="trp-hero-main">
          <span className="trp-hero-kicker">
            <LayoutDashboard size={14} />
            通用团总览工作台{mod?.tables.openHosting.enabled ? " · GM 与玩家平级开放" : ""}
          </span>
          <h1>欢迎回来，{user?.displayName ?? "冒险者"}</h1>
          <p>
            所有成员都可以设计角色卡样板。
            {canLaunch ? "发起新团后，你就是这张桌的主持人。" : "前往桌列表即可加入招募中的团。"}
          </p>
        </div>
        <div className="p-actions">
          {canLaunch && (
            <Link className="p-btn primary" to={createTableHref}>
              <Plus size={15} />
              发起新团
            </Link>
          )}
          {hasCapability("tables.scenario-studio-v1") &&
            mod?.capabilities.includes(`${moduleId}.scenario-studio-v1`) && (
              <a className="p-btn" href="/studio-lab.html">
                <ScrollText size={15} />
                剧本工作室
              </a>
            )}
          <Link className="p-btn" to={templatesHref}>
            <Puzzle size={15} />
            设计角色卡样板
          </Link>
          <Link className="p-btn" to={bookshelfHref}>
            <BookOpen size={15} />
            角色卡书架
          </Link>
          <button type="button" className="p-btn" disabled={loading} onClick={() => void load()}>
            <RefreshCw size={15} />
            刷新
          </button>
        </div>
      </section>

      {error && <div className="p-alert error">{error}</div>}

      {loading && !overview ? (
        <div className="p-empty">正在汇总你的跑团履历与角色卡数据…</div>
      ) : overview ? (
        <>
          {/* 4 Core KPI Cards */}
          <section className="trp-kpi-grid" aria-label="核心统计">
            <Link className="trp-kpi-card" to={tablesHref}>
              <div className="trp-kpi-top">
                <span>参加过的团</span>
                <span className="trp-kpi-icon" aria-hidden="true">
                  <Users size={16} />
                </span>
              </div>
              <div className="trp-kpi-value">{overview.joinedTables.total}</div>
              <div className="trp-kpi-sub">
                <span>
                  进行中 {overview.joinedTables.active} · 招募中 {overview.joinedTables.recruiting}
                </span>
                <span>已结团 {overview.joinedTables.ended}</span>
              </div>
            </Link>

            <Link className="trp-kpi-card" to={bookshelfHref}>
              <div className="trp-kpi-top">
                <span>已持有角色卡</span>
                <span className="trp-kpi-icon" aria-hidden="true">
                  <BookOpen size={16} />
                </span>
              </div>
              <div className="trp-kpi-value">{overview.ownedSheets.total}</div>
              <div className="trp-kpi-sub">
                <span>含立绘封面 {overview.ownedSheets.withPortrait} 张</span>
                <span>打开书架 →</span>
              </div>
            </Link>

            <Link className="trp-kpi-card" to={tablesHref}>
              <div className="trp-kpi-top">
                <span>带过的团（桌级GM）</span>
                <span className="trp-kpi-icon" aria-hidden="true">
                  <Crown size={16} />
                </span>
              </div>
              <div className="trp-kpi-value">{overview.hostedTables.total}</div>
              <div className="trp-kpi-sub">
                <span>
                  进行中 {overview.hostedTables.active} · 招募中 {overview.hostedTables.recruiting}
                </span>
                <span>已结团 {overview.hostedTables.ended}</span>
              </div>
            </Link>

            <Link className="trp-kpi-card" to={templatesHref}>
              <div className="trp-kpi-top">
                <span>创建的角色卡样板</span>
                <span className="trp-kpi-icon" aria-hidden="true">
                  <Puzzle size={16} />
                </span>
              </div>
              <div className="trp-kpi-value">{overview.createdTemplates.total}</div>
              <div className="trp-kpi-sub">
                <span>发布到桌 {overview.createdTemplates.publishedTableTemplates} 张</span>
                <span>样板工坊 →</span>
              </div>
            </Link>
          </section>

          {/* Dice luck & roll stats strip */}
          <section className="trp-dice-strip" aria-label="掷骰战绩统计">
            <div className="trp-dice-metric is-total">
              <small>
                <Dices size={12} style={{ verticalAlign: "middle", marginRight: 4 }} />
                累计掷骰次数
              </small>
              <strong>{overview.diceStats.totalRolls}</strong>
            </div>
            <div className="trp-dice-metric is-crit">
              <small>大成功（率 {critRate}）</small>
              <strong>{overview.diceStats.critSuccess}</strong>
            </div>
            <div className="trp-dice-metric is-fumble">
              <small>大失败（率 {fumbleRate}）</small>
              <strong>{overview.diceStats.critFail}</strong>
            </div>
            <div className="trp-dice-metric">
              <small>最近一次掷骰</small>
              <strong style={{ fontSize: 14, fontWeight: 700, paddingTop: 4 }}>
                {overview.diceStats.lastRollAt
                  ? dateTime(overview.diceStats.lastRollAt)
                  : "暂无记录"}
              </strong>
            </div>
          </section>

          <div className="trp-two-col">
            {/* Left: Active / Recruiting Tables Quick Resume */}
            <section className="px-panel">
              <div className="px-panel-title">
                <span>
                  <Sparkles size={15} style={{ verticalAlign: "middle", marginRight: 6 }} />
                  进行中与招募中的团（{overview.activeTables.length}）
                </span>
                <Link className="p-btn small" to={tablesHref}>
                  全部桌列表
                </Link>
              </div>
              {overview.activeTables.length === 0 ? (
                <div className="p-empty" style={{ padding: "24px 12px" }}>
                  <p>当前没有进行中或招募中的团。</p>
                  <div className="p-actions" style={{ justifyContent: "center" }}>
                    {canLaunch && (
                      <Link className="p-btn primary small" to={createTableHref}>
                        <Plus size={14} />
                        发起新团
                      </Link>
                    )}
                    <Link className="p-btn small" to={tablesHref}>
                      浏览全部桌
                    </Link>
                  </div>
                </div>
              ) : (
                <div className="trp-list">
                  {overview.activeTables.map((t) => (
                    <Link
                      key={t.id}
                      className="trp-row-card"
                      to={`/workspace/tables/${encodeURIComponent(t.id)}`}
                    >
                      <div className="trp-row-info">
                        <div className="trp-row-title">
                          <span>{t.title}</span>
                          <span className="p-badge">{STATUS_LABELS[t.status] ?? t.status}</span>
                          <span className="p-badge">
                            {t.role === "host" ? "桌级GM" : "参团玩家"}
                          </span>
                        </div>
                        <div className="trp-row-meta">
                          <span>默认骰面 D{t.defaultDie}</span>
                          <span>入座玩家 {t.playerCount} 人</span>
                          <span>更新于 {dateTime(t.updatedAt)}</span>
                        </div>
                      </div>
                      <span className="p-btn small">
                        进入
                        <ArrowUpRight size={13} />
                      </span>
                    </Link>
                  ))}
                </div>
              )}
            </section>

            {/* Right: Recent Sheets Mini-Bookshelf + Recent Templates */}
            <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
              <section className="px-panel">
                <div className="px-panel-title">
                  <span>
                    <BookOpen size={15} style={{ verticalAlign: "middle", marginRight: 6 }} />
                    最近角色卡
                  </span>
                  <Link className="p-btn small" to={bookshelfHref}>
                    打开书架
                  </Link>
                </div>
                {overview.recentSheets.length === 0 ? (
                  <p style={{ fontSize: 13, color: "var(--p-subtle)", margin: 0 }}>
                    尚未拥有角色卡；加入或创建桌并填写卡面后即可在这里快速翻阅。
                  </p>
                ) : (
                  <div className="trp-mini-books">
                    {overview.recentSheets.map((s) => {
                      const showImg = Boolean(s.portraitUrl && !failedPortraits[s.tableId]);
                      const tone = coverToneIndex(s.tableId);
                      return (
                        <Link
                          key={s.tableId}
                          className="trp-book is-mini"
                          style={{ textDecoration: "none" }}
                          to={`/workspace/tables/${encodeURIComponent(s.tableId)}`}
                        >
                          <div className="trp-book-top-badges">
                            <span
                              className={`trp-book-pill ${
                                s.tableStatus === "active"
                                  ? "is-active"
                                  : s.tableStatus === "recruiting"
                                    ? "is-recruiting"
                                    : ""
                              }`}
                            >
                              {STATUS_LABELS[s.tableStatus] ?? s.tableStatus}
                            </span>
                          </div>
                          {showImg ? (
                            <>
                              <img
                                className="trp-book-img"
                                src={s.portraitUrl!}
                                alt={`${s.characterName} 立绘`}
                                loading="lazy"
                                onError={() =>
                                  setFailedPortraits((prev) => ({ ...prev, [s.tableId]: true }))
                                }
                              />
                              <div className="trp-book-portrait-overlay">
                                <h3 className="trp-book-title">{s.tableTitle}</h3>
                                <span className="trp-book-char">{s.characterName}</span>
                              </div>
                            </>
                          ) : (
                            <div className={`trp-book-default tone-${tone}`}>
                              <div className="trp-book-default-frame">
                                <span className="trp-book-emblem" aria-hidden="true">
                                  <ScrollText size={16} />
                                </span>
                                <h3 className="trp-book-title">{s.tableTitle}</h3>
                                <span className="trp-book-char">{s.characterName}</span>
                              </div>
                            </div>
                          )}
                        </Link>
                      );
                    })}
                  </div>
                )}
              </section>

              <section className="px-panel">
                <div className="px-panel-title">
                  <span>
                    <Puzzle size={15} style={{ verticalAlign: "middle", marginRight: 6 }} />
                    最近卡面样板
                  </span>
                  <Link className="p-btn small" to={templatesHref}>
                    管理样板
                  </Link>
                </div>
                {overview.recentTemplates.length === 0 ? (
                  <p style={{ fontSize: 13, color: "var(--p-subtle)", margin: 0 }}>
                    还没有保存过个人样板，去样板工坊拼装第一套专属角色卡吧！
                  </p>
                ) : (
                  <div className="trp-list">
                    {overview.recentTemplates.map((tpl) => (
                      <Link key={tpl.id} className="trp-row-card" to={templatesHref}>
                        <div className="trp-row-info">
                          <div className="trp-row-title">
                            <span>{tpl.name}</span>
                            <span className="p-badge">
                              {tpl.sheetStyle === "cards" ? "模块风" : "纸面风"}
                            </span>
                          </div>
                          <div className="trp-row-meta">
                            <span>{tpl.widgetCount} 个组件</span>
                            <span>{dateTime(tpl.updatedAt)}</span>
                          </div>
                        </div>
                        <ArrowUpRight size={14} />
                      </Link>
                    ))}
                  </div>
                )}
              </section>
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}

export default TroupeOverviewPage;
