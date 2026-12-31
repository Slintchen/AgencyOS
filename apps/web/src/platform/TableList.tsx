import { useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import {
  ArrowLeft,
  BookOpen,
  ArrowUpRight,
  FileSpreadsheet,
  Lock,
  Plus,
  Puzzle,
  RefreshCw,
  X,
} from "lucide-react";
import { ApiError, dateTime, isCurrentSession, sessionGeneration } from "../api";
import { useAuth } from "../Auth";
import { hasSupportedSheets } from "../module-ui/registry";
import { createTable, listTables, prepareTableCreation } from "./api";
import { genericTableStatusLabels } from "./helpers";
import { usePlatform } from "./PlatformProvider";
import { useGenericTableListRealtime } from "./realtime";
import { useSocialEnabled } from "./social/api";
import { SocialEntry } from "./social/Entry";
import { noRelease, ReleasePicker, type ReleaseChoice } from "./ReleasePicker";
import { studioLaunch, takeRelease } from "./versions";
import "./release-picker.css";
import { supportsMulticlass, tableRuleSets } from "./rule-sets";
import "./rule-sets.css";
import { BotPicker, builtin, type BotChoice } from "./dice-bots/BotPicker";
import { tableFeatures } from "./tableFeatures";
import { saveTableSettings } from "./troupe/api";
import { isCustomTroupeModule } from "./troupe/types";
import type { GenericTable, GenericTableStatus } from "./types";

export function TableList() {
  const { moduleId } = useParams();
  const { sessionGen, user } = useAuth();
  // A form with a private release number or password belongs to one module and session only.
  return <ModuleTables key={`${sessionGen}:${user?.id}:${moduleId}`} moduleId={moduleId} />;
}

function ModuleTables({ moduleId }: { moduleId?: string }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const { key: locationKey } = useLocation();
  const openedLocation = useRef<string | null>(null);
  const navigate = useNavigate();
  const { user, meLoaded, refreshMe, sessionGen } = useAuth();
  const { moduleById, loading: modulesLoading, hasCapability } = usePlatform();
  const module = moduleById(moduleId);
  const social = useSocialEnabled();
  const mine = social && searchParams.get("scope") === "mine";
  const hosting = mine && searchParams.get("role") === "host";

  const [status, setStatus] = useState<GenericTableStatus | "all">("all");
  const [result, setResult] = useState<{ mine: boolean; tables: GenericTable[] }>();
  // A scope switch must never paint the previous personal response under the public heading.
  const tables =
    result?.mine === mine ? result.tables.filter((t) => !hosting || t.access.host) : [];
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [creating, setCreating] = useState(false);

  // Create-table modal form state (password is never persisted to storage).
  const [title, setTitle] = useState("");
  const [summary, setSummary] = useState("");
  const [password, setPassword] = useState("");
  const [unlisted, setUnlisted] = useState(false);
  const lostVisibility = unlisted && !social;
  const [ruleSet, setRuleSet] = useState("");
  const [allowMulticlass, setAllowMulticlass] = useState(false);
  const canSetMulticlass = supportsMulticlass(module, hasCapability);
  const lostMulticlass = allowMulticlass && !canSetMulticlass;
  const rules = tableRuleSets(module?.sheets);
  const supportsRules =
    hasCapability("tables.rule-sets-v1") && !!module && hasSupportedSheets(module);
  const rulesBlocked = rules.length ? !supportsRules || !rules.includes(ruleSet) : !!ruleSet;
  const [release, setRelease] = useState<ReleaseChoice>(noRelease);
  const supportsStudio = studioLaunch(module, hasCapability) === "generic";
  const hasCatalog = supportsStudio && hasCapability("tables.scenario-releases-v1");
  const lostStudio = !supportsStudio && release.mode !== "none";
  const releaseBlocked =
    lostStudio ||
    release.mode === "expired" ||
    (hasCatalog && release.mode === "manual" && !release.id.trim());
  const [choice, choose] = useState<BotChoice>(builtin);
  const supportsBots =
    hasCapability("tables.dice-bot-setup-v1") &&
    tableFeatures(module).chat &&
    module?.capabilities.includes(`${moduleId}.dice-bridge-v1`);
  const external = supportsBots && choice.source !== "builtin";
  const [defaultDie, setDefaultDie] = useState("100");
  const [createError, setCreateError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [createdPendingDie, setCreatedPendingDie] = useState<{
    tableId: string;
    title: string;
    targetDie: number;
  } | null>(null);
  const opRef = useRef<{ key: string; id: string } | null>(null);
  const reqStateRef = useRef({ seq: 0 });

  const load = useCallback(async () => {
    const seq = ++reqStateRef.current.seq;
    if (!moduleId || !module || module.state !== "running" || !module.tables.generic) {
      setResult(undefined);
      setLoading(false);
      return;
    }
    const gen = sessionGeneration();
    setError("");
    try {
      const list = await listTables(
        moduleId,
        status === "all" ? undefined : status,
        mine ? "mine" : undefined,
      );
      if (!isCurrentSession(gen) || seq !== reqStateRef.current.seq) return;
      setResult({ mine, tables: mine ? list : list.filter((t) => t.visibility !== "unlisted") });
    } catch (e) {
      if (!isCurrentSession(gen) || seq !== reqStateRef.current.seq) return;
      if (mine) setResult(undefined);
      setError((e as Error).message);
    } finally {
      if (isCurrentSession(gen) && seq === reqStateRef.current.seq) setLoading(false);
    }
  }, [moduleId, module, status, mine]);

  useEffect(() => {
    const reqState = reqStateRef.current;
    setLoading(true);
    setResult(undefined);
    void load();
    return () => {
      reqState.seq++;
    };
  }, [load]);

  useGenericTableListRealtime(
    module?.state === "running" && module.tables.generic ? moduleId : undefined,
    load,
  );

  const canLaunch = meLoaded && !!moduleId && (user?.canLaunch ?? []).includes(moduleId);
  const supportsSheets = !!module && hasSupportedSheets(module);
  const isCustomTroupe = isCustomTroupeModule(module);
  const wantsCreate = searchParams.get("create") === "1";

  function showScope(scope: "public" | "mine" | "host") {
    const next = new URLSearchParams(searchParams);
    if (scope === "public") next.delete("scope");
    else next.set("scope", "mine");
    if (scope === "host") next.set("role", "host");
    else next.delete("role");
    setStatus("all");
    setSearchParams(next);
  }

  function enterCreatedTable(id: string) {
    navigate(`/workspace/tables/${encodeURIComponent(id)}`, {
      state: social ? { inviteOnCreate: true } : null,
    });
  }

  const openCreate = useCallback((choice: ReleaseChoice) => {
    opRef.current = null;
    setUnlisted(false);
    setPassword("");
    setRuleSet("");
    setAllowMulticlass(false);
    setRelease(choice);
    setCreatedPendingDie(null);
    setCreateError("");
    choose(builtin);
    setCreating(true);
  }, []);

  function closeCreate() {
    opRef.current = null;
    setPassword("");
    setRuleSet("");
    setAllowMulticlass(false);
    setRelease(noRelease);
    setCreating(false);
  }

  useEffect(() => {
    if (
      !wantsCreate ||
      !canLaunch ||
      !moduleId ||
      !module ||
      module.state !== "running" ||
      !module.tables.generic ||
      openedLocation.current === locationKey ||
      !isCurrentSession(sessionGen)
    ) {
      return;
    }
    // The receipt is single-use. StrictMode may replay this effect before URL replacement.
    openedLocation.current = locationKey;
    const handoff = searchParams.get("handoff");
    if (handoff === null) openCreate(noRelease);
    else {
      const id = takeRelease(moduleId, handoff);
      openCreate(id ? { mode: "selected", id } : { mode: "expired", id: "" });
    }
    const next = new URLSearchParams(searchParams);
    next.delete("create");
    next.delete("handoff");
    setSearchParams(next, { replace: true });
  }, [
    wantsCreate,
    canLaunch,
    moduleId,
    module,
    sessionGen,
    locationKey,
    searchParams,
    setSearchParams,
    openCreate,
  ]);

  useEffect(() => {
    // A spent launch grant must not prevent the existing table's default-die retry.
    if (creating && !canLaunch && !submitting && !createdPendingDie) {
      closeCreate();
      setPassword("");
      setTitle("");
      setSummary("");
    }
  }, [creating, canLaunch, submitting, createdPendingDie]);

  if (modulesLoading && !module) {
    return <div className="p-empty">正在读取模块信息…</div>;
  }

  if (!moduleId || !module || module.state !== "running" || !module.tables.generic) {
    return (
      <div className="p-empty">
        <h3>该模块当前无法使用通用桌</h3>
        <p>
          {module?.reason
            ? `${module.reason.code}：${module.reason.message}`
            : "模块不存在、未运行，或不使用平台通用桌流程。"}
        </p>
        <Link className="p-btn primary" to="/workspace">
          <ArrowLeft size={15} />
          返回模块大厅
        </Link>
      </div>
    );
  }

  if (!hasCapability("tables.generic-v1")) {
    return (
      <div className="p-empty">
        <h3>服务端不支持通用桌能力</h3>
        <p>当前服务端未声明 `tables.generic-v1` 能力，无法打开通用桌。</p>
        <Link className="p-btn" to="/workspace">
          返回模块大厅
        </Link>
      </div>
    );
  }

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    if (!moduleId || submitting || !isCurrentSession(sessionGen)) return;
    if (
      !createdPendingDie &&
      (!canLaunch || releaseBlocked || rulesBlocked || lostMulticlass || lostVisibility)
    )
      return;
    const gen = sessionGeneration();
    const parsedDie = Number(defaultDie.trim());
    if (external && !choice.id) {
      setCreateError("请选择可用的骰娘，或改用内置掷骰。");
      return;
    }
    if (
      isCustomTroupe &&
      !external &&
      (!Number.isInteger(parsedDie) || parsedDie < 1 || parsedDie > 1000)
    ) {
      setCreateError("默认骰面必须是 1 到 1000 之间的整数。");
      return;
    }

    // Retry saving defaultDie on an already-created table without creating a duplicate table.
    if (createdPendingDie) {
      setSubmitting(true);
      setCreateError("");
      try {
        await saveTableSettings(createdPendingDie.tableId, { defaultDie: parsedDie });
        if (!isCurrentSession(gen)) return;
        const targetId = createdPendingDie.tableId;
        setCreatedPendingDie(null);
        setTitle("");
        setSummary("");
        setPassword("");
        setDefaultDie("100");
        closeCreate();
        enterCreatedTable(targetId);
      } catch (err) {
        setCreatedPendingDie((prev) => (prev ? { ...prev, targetDie: parsedDie } : null));
        setCreateError(
          `桌面「${createdPendingDie.title}」已创建，但默认骰面（D${parsedDie}）仍未保存：${(err as Error).message}。你可以继续重试，或先以默认 D100 进入本桌。`,
        );
      } finally {
        setSubmitting(false);
      }
      return;
    }

    const trimmedTitle = title.trim();
    const trimmedSummary = summary.trim();
    if (!trimmedTitle) return;
    if (password && password.length < 4) {
      setCreateError("加入密码至少需要 4 个字符。");
      return;
    }
    setSubmitting(true);
    setCreateError("");
    try {
      const { request, operation } = prepareTableCreation(
        {
          module: moduleId,
          title: trimmedTitle,
          ruleSet: ruleSet || undefined,
          allowMulticlass: canSetMulticlass ? allowMulticlass : undefined,
          summary: trimmedSummary || undefined,
          visibility: unlisted ? "unlisted" : undefined,
          password: unlisted ? undefined : password || undefined,
          diceBotId: external ? choice.id : undefined,
          scenarioReleaseId: release.id,
        },
        opRef.current,
        isCustomTroupe && !external ? parsedDie : undefined,
      );
      opRef.current = operation;
      const created = await createTable(request);
      if (!isCurrentSession(gen)) return;
      opRef.current = null;
      setRelease(noRelease);
      void refreshMe();
      if (isCustomTroupe && !external) {
        try {
          await saveTableSettings(created.id, { defaultDie: parsedDie });
          if (!isCurrentSession(gen)) return;
        } catch (dieErr) {
          if (!isCurrentSession(gen)) return;
          void load();
          setCreatedPendingDie({
            tableId: created.id,
            title: created.title || trimmedTitle,
            targetDie: parsedDie,
          });
          setCreateError(
            `桌面「${created.title || trimmedTitle}」已创建，但默认骰面（D${parsedDie}）保存失败：${(dieErr as Error).message}。你可以点击重试保存，或先以默认 D100 进入本桌。`,
          );
          return;
        }
      }
      setCreatedPendingDie(null);
      setTitle("");
      setSummary("");
      setPassword("");
      setDefaultDie("100");
      closeCreate();
      enterCreatedTable(created.id);
    } catch (err) {
      setCreateError(
        err instanceof ApiError && err.code === "STUDIO_NOT_FOUND"
          ? "找不到该发布版。请检查发布号，确认是本人在当前模块发布的版本，而非草稿号。"
          : (err as Error).message,
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div>
      <div className="p-head">
        <div>
          <h1>{module.name ?? moduleId} · 通用桌</h1>
          <p>
            {module.tables.openHosting.policy === "gm"
              ? "仅平台 GM 可以发起新桌，已开桌的主持不受影响。"
              : isCustomTroupe && module.tables.openHosting.enabled
                ? "GM 与玩家平级开放：所有登录用户均可发起新桌并设计角色卡样板，创建者即成为该桌的桌级 GM。"
                : module.tables.openHosting.enabled
                  ? "已开启多 GM 开放主持，注册用户可发起并管理自己的桌。"
                  : "仅平台 GM 或持有本模块发起授权的用户可发起新桌。"}
          </p>
        </div>
        <div className="p-actions">
          <SocialEntry />
          {supportsStudio && (
            <a className="p-btn" href="/studio-lab.html">
              <BookOpen size={15} />
              剧本工作室
            </a>
          )}
          {isCustomTroupe ? (
            <Link
              className="p-btn"
              to={`/workspace/modules/${encodeURIComponent(moduleId)}/templates`}
            >
              <Puzzle size={15} />
              角色卡样板
            </Link>
          ) : (
            supportsSheets && (
              <Link
                className="p-btn"
                to={`/workspace/modules/${encodeURIComponent(moduleId)}/sheets`}
              >
                <FileSpreadsheet size={15} />
                我的角色卡
              </Link>
            )
          )}
          <button type="button" className="p-btn" disabled={loading} onClick={() => void load()}>
            <RefreshCw size={15} />
            刷新
          </button>
          {canLaunch && (
            <button type="button" className="p-btn primary" onClick={() => openCreate(noRelease)}>
              <Plus size={15} />
              发起新桌
            </button>
          )}
        </div>
      </div>

      {social && (
        <div className="p-actions" role="group" aria-label="团桌范围" style={{ marginBottom: 12 }}>
          <button
            type="button"
            className={`p-btn ${!mine ? "primary" : ""}`}
            aria-pressed={!mine}
            onClick={() => showScope("public")}
          >
            公共大厅
          </button>
          <button
            type="button"
            className={`p-btn ${mine && !hosting ? "primary" : ""}`}
            aria-pressed={mine && !hosting}
            onClick={() => showScope("mine")}
          >
            我的团
          </button>
          {mine && (
            <button
              type="button"
              className={`p-btn ${hosting ? "primary" : ""}`}
              aria-pressed={hosting}
              onClick={() => showScope("host")}
            >
              我主持的
            </button>
          )}
        </div>
      )}
      <div className="p-tabs" role="tablist" aria-label="桌状态筛选">
        {(["all", "recruiting", "active", "ended"] as const).map((tab) => (
          <button
            key={tab}
            type="button"
            role="tab"
            aria-selected={status === tab}
            className={`p-tab ${status === tab ? "active" : ""}`}
            onClick={() => setStatus(tab)}
          >
            {tab === "all" ? "全部" : genericTableStatusLabels[tab]}
          </button>
        ))}
      </div>

      {error && <div className="p-alert error">{error}</div>}
      {wantsCreate && meLoaded && !canLaunch && (
        <div className="p-alert error" role="alert">
          当前账号无权在本模块发起新桌。
        </div>
      )}

      {loading && !tables.length ? (
        <div className="p-empty">正在加载桌列表…</div>
      ) : !tables.length ? (
        <div className="p-empty">
          <h3>暂无符合条件的桌</h3>
          <p>
            {mine
              ? "这里显示你主持或已加入的桌，包括非公开桌。"
              : canLaunch
                ? "点击右上角“发起新桌”即可创建。"
                : "等待主持人发起新桌。"}
          </p>
        </div>
      ) : (
        <div className="p-grid">
          {tables.map((t) => (
            <section key={t.id} className="p-card">
              <div className="p-card-head" style={{ flexWrap: "wrap" }}>
                <div style={{ overflowWrap: "anywhere" }}>
                  <h2>{t.title}</h2>
                  <small style={{ color: "var(--p-subtle)" }}>
                    主持：{t.hosts.map((h) => h.displayName).join("、") || "—"} · 玩家{" "}
                    {t.players.length} 人
                  </small>
                </div>
                <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                  {t.visibility === "unlisted" ? (
                    <span className="p-badge warn">非公开</span>
                  ) : (
                    t.private && (
                      <span className="p-badge warn" title="需要密码加入">
                        <Lock size={11} />
                        公开 · 需密码
                      </span>
                    )
                  )}
                  <span
                    className={`p-badge ${
                      t.status === "active" ? "ok" : t.status === "recruiting" ? "accent" : ""
                    }`}
                  >
                    {genericTableStatusLabels[t.status]}
                  </span>
                </div>
              </div>
              {t.summary && (
                <p style={{ margin: 0, fontSize: 14, color: "var(--p-muted)" }}>{t.summary}</p>
              )}
              <div className="p-chips">
                {t.ruleSet ? (
                  <span className="p-badge accent p-rule-badge">规则 {t.ruleSet}</span>
                ) : rules.length > 0 ? (
                  <span className="p-badge warn p-rule-badge">规则版本未标明</span>
                ) : null}
                {canSetMulticlass && (
                  <span className="p-badge">{t.allowMulticlass ? "允许兼职" : "不允许兼职"}</span>
                )}
                {t.access.host && <span className="p-badge accent">你是主持人</span>}
                {t.access.member && <span className="p-badge ok">已入座</span>}
                {t.access.viewer && !t.access.host && !t.access.member && (
                  <span className="p-badge">旁观只读</span>
                )}
                <span className="p-chip">创建于 {dateTime(t.createdAt)}</span>
              </div>
              <div className="p-actions" style={{ marginTop: "auto" }}>
                <Link
                  className="p-btn primary small"
                  to={`/workspace/tables/${encodeURIComponent(t.id)}`}
                >
                  进入本桌
                  <ArrowUpRight size={14} />
                </Link>
              </div>
            </section>
          ))}
        </div>
      )}

      {creating && (canLaunch || createdPendingDie) && (
        <div
          className="platform-overlay"
          onClick={(e) => {
            if (e.target === e.currentTarget && !submitting) closeCreate();
          }}
        >
          <section className="platform-modal" role="dialog" aria-modal="true" aria-label="发起新桌">
            <div className="platform-modal-head">
              <h2>发起新桌 · {module.name ?? moduleId}</h2>
              <button
                type="button"
                className="p-btn ghost small"
                aria-label="关闭"
                disabled={submitting}
                onClick={closeCreate}
              >
                <X size={16} />
              </button>
            </div>
            <form onSubmit={handleCreate}>
              <div className="p-field">
                <label htmlFor="new-table-title">桌标题</label>
                <input
                  id="new-table-title"
                  className="p-input"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  maxLength={80}
                  required
                  disabled={!!createdPendingDie}
                  placeholder="输入本局标题"
                />
              </div>
              {!createdPendingDie && rules.length > 0 && supportsRules && (
                <fieldset
                  className="p-field p-rule-picker"
                  disabled={submitting}
                  aria-describedby="new-table-rules-note"
                >
                  <legend>规则版本（必选）</legend>
                  <div className="p-rule-options">
                    {rules.map((value) => (
                      <label key={value}>
                        <input
                          type="radio"
                          name="ruleSet"
                          value={value}
                          checked={ruleSet === value}
                          required
                          onChange={() => {
                            setRuleSet(value);
                            setCreateError("");
                          }}
                        />
                        <span>{value}</span>
                      </label>
                    ))}
                  </div>
                  <small id="new-table-rules-note">
                    开桌后不能改版。玩家和 NPC 只能使用同版角色卡。
                  </small>
                </fieldset>
              )}
              {!createdPendingDie && rulesBlocked && (ruleSet || !supportsRules) && (
                <div className="p-alert error" role="alert">
                  {!supportsRules && rules.length
                    ? "当前客户端或服务端不支持此模块的规则版本，暂时无法开桌。"
                    : rules.length
                      ? "所选规则版本已失效，请重新选择。"
                      : "模块规则已变更，请关闭后重新开桌。"}
                </div>
              )}
              {!createdPendingDie && canSetMulticlass && (
                <div className="p-field">
                  <div className="p-rule-options">
                    <label>
                      <input
                        type="checkbox"
                        name="allowMulticlass"
                        checked={allowMulticlass}
                        disabled={submitting}
                        aria-describedby="new-table-multiclass-note"
                        onChange={(e) => {
                          setAllowMulticlass(e.target.checked);
                          setCreateError("");
                        }}
                      />
                      允许兼职
                    </label>
                  </div>
                  <small id="new-table-multiclass-note">
                    默认关闭。勾选后，玩家和 NPC 都可以使用兼职角色卡。开桌后不能更改。
                  </small>
                </div>
              )}
              {!createdPendingDie && lostMulticlass && (
                <div className="p-alert error" role="alert">
                  当前模块或服务端已不支持兼职，请关闭后重新开桌。
                </div>
              )}
              <div className="p-field">
                <label htmlFor="new-table-summary">简介（选填）</label>
                <textarea
                  id="new-table-summary"
                  className="p-textarea"
                  value={summary}
                  onChange={(e) => setSummary(e.target.value)}
                  maxLength={2000}
                  disabled={!!createdPendingDie}
                  placeholder="说明招募信息或跑团安排"
                />
              </div>
              {!createdPendingDie && supportsStudio && (
                <ReleasePicker
                  moduleId={hasCatalog ? moduleId : undefined}
                  choice={release}
                  choose={(value) => {
                    setRelease(value);
                    setCreateError("");
                  }}
                  disabled={submitting}
                />
              )}
              {lostStudio && (
                <div className="p-alert error" role="alert">
                  该模块已不支持剧本绑定。
                  <button
                    type="button"
                    className="p-btn small"
                    disabled={submitting}
                    onClick={() => {
                      setRelease(noRelease);
                      setCreateError("");
                    }}
                  >
                    改开普通桌
                  </button>
                </div>
              )}
              {supportsBots && (
                <BotPicker
                  key={`${moduleId}:${user?.id}`}
                  choice={choice}
                  choose={(value) => {
                    choose(value);
                    setCreateError("");
                  }}
                  disabled={submitting || !!createdPendingDie}
                />
              )}
              {isCustomTroupe && !external && (
                <div className="p-field">
                  <label htmlFor="new-table-default-die">默认骰面（1–1000）</label>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 6 }}>
                    {[100, 20, 12, 10, 6].map((sides) => (
                      <button
                        key={sides}
                        type="button"
                        className={`px-width-pill ${Number(defaultDie) === sides ? "active" : ""}`}
                        onClick={() => setDefaultDie(String(sides))}
                      >
                        D{sides}
                      </button>
                    ))}
                  </div>
                  <input
                    id="new-table-default-die"
                    type="number"
                    className="p-input"
                    min={1}
                    max={1000}
                    step={1}
                    required
                    value={defaultDie}
                    onChange={(e) => setDefaultDie(e.target.value)}
                    placeholder="1–1000，默认 100"
                  />
                  <small>
                    用于本桌的 /r、/ra 判定及角色卡 ra 快捷骰点（开桌后主持人仍可用 /set 修改）
                  </small>
                </div>
              )}
              {!createdPendingDie && (
                <fieldset
                  className="p-field p-rule-picker"
                  disabled={submitting}
                  aria-describedby="new-table-visibility-note"
                >
                  <legend>可见范围（开桌后不可更改）</legend>
                  <div className="p-rule-options">
                    <label>
                      <input
                        type="radio"
                        name="visibility"
                        value="public"
                        checked={!unlisted}
                        onChange={() => {
                          setUnlisted(false);
                          setCreateError("");
                        }}
                      />
                      公开
                    </label>
                    <label>
                      <input
                        type="radio"
                        name="visibility"
                        value="unlisted"
                        disabled={!social}
                        checked={unlisted}
                        onChange={() => {
                          setUnlisted(true);
                          setPassword("");
                          opRef.current = null;
                          setCreateError("");
                        }}
                      />
                      非公开
                    </label>
                  </div>
                  <small id="new-table-visibility-note" aria-live="polite">
                    {!social
                      ? "当前服务器不支持非公开桌，请升级服务器后再使用。"
                      : unlisted
                        ? "只接受好友邀请或邀请码报名，不在大厅展示。已清空加入密码。开桌后不能改为公开，也不能移交主持。可从「我的团 → 我主持的」找回。"
                        : "在公共大厅展示。设置密码后，受邀好友也需输入密码。"}
                  </small>
                </fieldset>
              )}
              {!unlisted && !createdPendingDie && (
                <div className="p-field">
                  <label htmlFor="new-table-password">加入密码（选填，4–64 位，不保存本地）</label>
                  <input
                    id="new-table-password"
                    type="password"
                    className="p-input"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    maxLength={64}
                    disabled={submitting}
                    autoComplete="new-password"
                    placeholder="留空则加入时无需密码"
                  />
                </div>
              )}
              {createError && (
                <div className="p-alert error" role="alert">
                  {createError}
                </div>
              )}
              <div className="p-actions" style={{ justifyContent: "flex-end" }}>
                {createdPendingDie ? (
                  <>
                    <button
                      type="button"
                      className="p-btn"
                      disabled={submitting}
                      onClick={() => {
                        const targetId = createdPendingDie.tableId;
                        setCreatedPendingDie(null);
                        closeCreate();
                        enterCreatedTable(targetId);
                      }}
                    >
                      以默认 D100 进入本桌
                    </button>
                    <button type="submit" className="p-btn primary" disabled={submitting}>
                      {submitting ? "正在重试…" : "重试保存默认骰并进入"}
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      className="p-btn"
                      disabled={submitting}
                      onClick={closeCreate}
                    >
                      取消
                    </button>
                    <button
                      type="submit"
                      className="p-btn primary"
                      disabled={
                        submitting ||
                        rulesBlocked ||
                        lostMulticlass ||
                        lostVisibility ||
                        releaseBlocked ||
                        !!(external && !choice.id)
                      }
                    >
                      {submitting ? "正在创建…" : unlisted ? "创建非公开桌" : "确认创建"}
                    </button>
                  </>
                )}
              </div>
            </form>
          </section>
        </div>
      )}
    </div>
  );
}
