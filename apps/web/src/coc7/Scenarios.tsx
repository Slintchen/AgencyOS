import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import {
  ArrowLeft,
  ArrowUpRight,
  CalendarDays,
  FileText,
  Lock,
  Play,
  Plus,
  Users,
} from "lucide-react";
import { useAuth } from "../Auth";
import { usePlatform } from "../platform/PlatformProvider";
import { isCurrentSession, patch, post } from "../api";
import { useSocialEnabled } from "../platform/social/api";
import { AddFriend, InviteControls } from "../platform/social/Controls";
import { SocialEntry } from "../platform/social/Entry";
import { noRelease, type ReleaseChoice } from "../platform/ReleasePicker";
import { studioLaunch } from "../platform/versions";
import {
  canLaunchModule,
  canViewCocScenario,
  isCocScenarioKeeper,
  isCocScenarioObserver,
  isCocScenarioParticipant,
  isPlatformGm,
} from "../platform/permissions";
import { clearDraft, useDraftBusy, useDraftEdits, useDraftScope } from "../drafts";
import { CocConflict, CocDraftNotice, CocError, CocModal, useCoc } from "./shared";
import type { Card, Scenario } from "./types";
import { statusLabel } from "./types";
import { HistoryFilters, HistoryPager, HistoryJoin } from "./History";
import { joinFailure, joinRequest, type JoinIntent, type PendingCopy } from "./joinRequest";
import { useHistoryPage } from "./useHistory";
import { InvestigationTools } from "./InvestigationTools";
import { NpcPanel } from "./Npcs";
import { CardReview } from "./CardReview";
import { EnrollmentNotice } from "./Enrollment";
import { EnrollmentDismiss, type DismissTarget } from "./EnrollmentDismiss";
import { useScenarioListRefresh } from "./tableEvents";
import {
  investigationPrefill,
  launchFailure,
  prepareInvestigation,
  StudioLaunch,
  type LaunchOperation,
} from "./StudioLaunch";
import "./studio-launch.css";

const reviewLabel = {
  pending: "待审核",
  approved: "已通过",
  changes_requested: "需修改",
};
function localTime(iso?: string | null) {
  return iso
    ? new Intl.DateTimeFormat("sv-SE", {
        timeZone: "Asia/Singapore",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      })
        .format(new Date(iso))
        .replace(" ", "T")
    : "";
}

export function CocScenarios() {
  const { user, sessionGen } = useAuth();
  return <ScenarioList key={`${sessionGen}:${user?.id}`} />;
}

function ScenarioList() {
  const { user, sessionGen, meLoaded, refreshMe } = useAuth();
  const social = useSocialEnabled();
  const navigate = useNavigate();
  const canLaunch = canLaunchModule(user, meLoaded, "coc7");
  const history = useHistoryPage<Scenario>("scenarios");
  // Sealing no longer broadcasts the table ID to the entire lobby.
  const otherActive = history.items?.some(
    (s) =>
      s.status === "active" && s.keeperId !== user?.id && !isCocScenarioParticipant(s, user?.id),
  );
  useScenarioListRefresh(history.refresh, 12000, undefined, otherActive ? 12000 : 60000);
  const [create, setCreate] = useState<ReleaseChoice | null>(null);
  const [params, setParams] = useSearchParams();
  const { key, state } = useLocation();
  const opened = useRef<string | null>(null);
  const wantsCreate = params.get("create") === "1";
  useEffect(() => {
    if (!wantsCreate || !canLaunch || opened.current === key || !isCurrentSession(sessionGen))
      return;
    // StrictMode can repeat this effect before replacing the single-use URL.
    opened.current = key;
    setCreate(investigationPrefill(params.get("handoff")));
    const next = new URLSearchParams(params);
    next.delete("create");
    next.delete("handoff");
    setParams(next, { replace: true, state });
  }, [wantsCreate, canLaunch, key, sessionGen, params, setParams, state]);
  return (
    <>
      <div className="abyss-page-title">
        <div>
          <small>NOTICES FROM THE UNKNOWN</small>
          <h1>{user?.role === "gm" ? "剧本管理" : "招募启事"}</h1>
          <p>选择一位调查员，与其他人一同踏入未知。</p>
        </div>
        <div className="abyss-actions">
          <SocialEntry />
          {canLaunch && (
            <button className="abyss-primary" onClick={() => setCreate(noRelease)}>
              <Plus size={18} />
              发布剧本
            </button>
          )}
        </div>
      </div>
      {wantsCreate && meLoaded && !canLaunch && (
        <p role="alert">当前账号没有开桌权限。未发起调查，请联系平台 GM 核对授权。</p>
      )}
      {social && (
        <div className="abyss-actions">
          <Link to="/coc/scenarios">公开大厅</Link>
          <Link to="/coc/scenarios?scope=mine">我的调查</Link>
          <Link to="/coc/scenarios?scope=keeper">我主持的</Link>
          <Link to="/coc/scenarios?scope=player&status=recruiting">我的报名</Link>
        </div>
      )}
      <HistoryFilters history={history} />
      <div className="abyss-scenario-grid">
        {history.items?.map((s) => (
          <Link className="abyss-scenario" key={s.id} to={"/coc/scenarios/" + s.id}>
            <header>
              <span className={"abyss-tag " + s.status}>{statusLabel[s.status]}</span>
              {s.visibility === "unlisted" ? (
                <span className="abyss-tag">非公开</span>
              ) : (
                s.private && (
                  <span className="abyss-tag" title="报名需要守密人给的房间密码">
                    <Lock size={12} /> 公开 · 需密码
                  </span>
                )
              )}
              <FileText size={22} />
            </header>
            <span className="abyss-eyebrow">
              {s.era} / {s.keeperName}
            </span>
            <h2>{s.title}</h2>
            <p>{s.summary || "真相尚待揭晓。"}</p>
            <div className="abyss-scenario-meta">
              <span>
                <Users size={15} />
                {s.participants.length} / {s.capacity}
              </span>
              <span>{s.pointBuy ? `购点 ≤ ${s.pointCap}` : "随机属性卡"}</span>
            </div>
            <footer>
              {s.scheduledAt || "开场时间待定"}
              <ArrowUpRight size={18} />
            </footer>
          </Link>
        ))}
      </div>
      {history.items?.length === 0 && (
        <div className="abyss-empty">
          <FileText />
          <h3>{history.filtered ? "没有符合条件的调查" : "尚无调查启事"}</h3>
          <p>{history.filtered ? "请调整筛选条件或返回首页。" : "等待守密人带来第一桩事件。"}</p>
        </div>
      )}
      <HistoryPager history={history} />
      {create && (
        <ScenarioForm
          initialRelease={create}
          close={() => setCreate(null)}
          saved={(created) => {
            setCreate(null);
            void refreshMe();
            if (social && created?.id)
              navigate(`/coc/scenarios/${created.id}`, { state: { inviteOnCreate: true } });
            else history.restart();
          }}
        />
      )}
    </>
  );
}
const scenarioLabels: Record<string, string> = {
  title: "剧本名称",
  summary: "剧本简介",
  era: "年代",
  startMode: "开场时间",
  localTime: "开团日期",
  capacity: "人数上限",
  pointBuy: "购点",
  pointCap: "购点上限",
  recommendation: "推荐加点",
  keeperNotes: "私密笔记",
  visibility: "可见范围",
};
function ScenarioForm({
  scenario,
  initialRelease = noRelease,
  close,
  saved,
}: {
  scenario?: Scenario;
  initialRelease?: ReleaseChoice;
  close: () => void;
  saved: (created?: Scenario) => void;
}) {
  const { user, meLoaded, sessionGen } = useAuth();
  const {
    moduleById,
    hasCapability,
    loading,
    error: platformError,
    refreshModules,
  } = usePlatform();
  const supportsStudio =
    !platformError && studioLaunch(moduleById("coc7"), hasCapability) === "module";
  const social = useSocialEnabled() && !platformError && !loading;
  const [release, choose] = useState(initialRelease);
  const operation = useRef<LaunchOperation | undefined>(undefined);
  const scope = useDraftScope(`coc-scenario:${scenario?.id ?? "new"}`);
  // The latest record: `version` below is sent with it, so conflicts must be judged against it.
  const start = {
    title: scenario?.title ?? "",
    summary: scenario?.summary ?? "",
    era: scenario?.era ?? "1920年代",
    scheduledAt: scenario?.scheduledAt ?? "",
    startMode: scenario?.startMode ?? (scenario?.scheduledAt ? "legacy" : "unscheduled"),
    localTime: localTime(scenario?.scheduledFor),
    capacity: scenario?.capacity ?? 4,
    pointBuy: scenario?.pointBuy ?? false,
    pointCap: scenario?.pointCap ?? 460,
    recommendation: scenario?.recommendation ?? "",
    keeperNotes: scenario?.keeperNotes ?? "",
    visibility: scenario?.visibility ?? "public",
  };
  const draft = useDraftEdits(scope, start);
  const form = draft.value,
    update = draft.edit;
  const unlisted = form.visibility === "unlisted";
  const blocked =
    !scenario &&
    ((unlisted && !social) ||
      (release.mode !== "none" &&
        (!supportsStudio || release.mode === "expired" || !release.id.trim())));
  const [error, setError] = useState(""),
    [busy, setBusy] = useDraftBusy(scope);
  // Kept out of the saved draft on purpose: a room password never goes to local storage.
  const [password, setPassword] = useState(""),
    [clearPassword, setClearPassword] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy || draft.conflicts.length || blocked || !isCurrentSession(sessionGen)) return;
    setBusy(true);
    setError("");
    try {
      const { localTime: time, visibility, ...fields } = form;
      const body = {
        ...fields,
        scheduledFor:
          form.startMode === "scheduled" ? new Date(time + ":00+08:00").toISOString() : null,
        pointCap: form.pointBuy ? form.pointCap : null,
        ...(!scenario && unlisted ? { visibility } : {}),
        ...(unlisted ? {} : clearPassword ? { password: null } : password ? { password } : {}),
      };
      let created: Scenario | undefined;
      if (scenario)
        await patch("/coc7/scenarios/" + scenario.id, {
          ...body,
          version: scenario.version,
        });
      else {
        const launch = prepareInvestigation(
          body,
          release,
          supportsStudio,
          canLaunchModule(user, meLoaded, "coc7"),
          operation.current,
        );
        operation.current = launch.operation;
        created = await post<Scenario>("/coc7/scenarios", launch.body);
      }
      if (!isCurrentSession(sessionGen)) return;
      clearDraft(scope);
      saved(created);
    } catch (e) {
      if (isCurrentSession(sessionGen))
        setError(!scenario && release.mode !== "none" ? launchFailure(e) : (e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <CocModal
      title={scenario ? "编辑调查" : "发起调查"}
      close={() => {
        if (!busy) close();
      }}
      wide
    >
      <form onSubmit={submit}>
        <CocDraftNotice
          scope={scope}
          locked={busy}
          outdated={draft.outdated.map((k) => scenarioLabels[k] ?? k)}
        />
        {!scenario && (
          <StudioLaunch
            choice={release}
            choose={(choice) => {
              choose(choice);
              setError("");
            }}
            supported={supportsStudio}
            catalog={hasCapability("tables.scenario-releases-v1")}
            loading={loading}
            busy={busy}
            refresh={() => void refreshModules()}
          />
        )}
        <label>
          剧本名称
          <input
            required
            maxLength={100}
            value={form.title}
            onChange={(e) => update("title", e.target.value)}
            placeholder="例如：雨夜来信"
          />
        </label>
        <div className="abyss-form-grid">
          <label>
            年代
            <input
              value={form.era}
              maxLength={60}
              onChange={(e) => update("era", e.target.value)}
            />
          </label>
          <label>
            开场时间
            <select
              aria-label="开场时间"
              value={form.startMode}
              onChange={(e) => update("startMode", e.target.value)}
            >
              <option value="unscheduled">时间待定</option>
              <option value="scheduled">选择日期与时间</option>
              <option value="when_full">人满就开</option>
              {scenario?.startMode === "legacy" && <option value="legacy">保留原安排</option>}
            </select>
            {form.startMode === "scheduled" && (
              <input
                type="datetime-local"
                aria-label="开团日期与时间"
                required
                value={form.localTime}
                onChange={(e) => update("localTime", e.target.value)}
                onInput={(e) => update("localTime", e.currentTarget.value)}
              />
            )}
            {form.startMode === "scheduled" && <small>北京时间／新加坡时间（UTC+8）</small>}
            {form.startMode === "when_full" && (
              <small>满员后仍须通过角色卡审核，由 KP 手动开场。</small>
            )}
          </label>
          <label>
            人数上限
            <input
              type="number"
              min={1}
              max={30}
              required
              value={form.capacity}
              onChange={(e) => update("capacity", Number(e.target.value))}
            />
          </label>
        </div>
        <label>
          剧本简介
          <textarea
            rows={4}
            maxLength={12000}
            value={form.summary}
            onChange={(e) => update("summary", e.target.value)}
            placeholder="向调查员介绍事件的开端…"
          />
        </label>
        <div className="abyss-point-rule">
          <label className="abyss-check">
            <input
              type="checkbox"
              checked={form.pointBuy}
              onChange={(e) => update("pointBuy", e.target.checked)}
            />
            购点 · 允许手动分配属性的角色卡
          </label>
          {form.pointBuy ? (
            <label>
              购点属性总额上限
              <input
                type="number"
                min={40}
                max={720}
                required
                value={form.pointCap}
                onChange={(e) => update("pointCap", Number(e.target.value))}
              />
              <small>力量、体质、体型、敏捷、外貌、智力、意志、教育之和；幸运不计入。</small>
            </label>
          ) : (
            <p className="abyss-muted">
              未启用购点：仅接受随机属性卡，包括玩家自报随机来源的导入卡。
            </p>
          )}
        </div>
        <label>
          推荐加点与人物建议
          <textarea
            rows={3}
            maxLength={6000}
            value={form.recommendation}
            onChange={(e) => update("recommendation", e.target.value)}
            placeholder="例如：推荐侦查、图书馆使用与外语；购点建议 420～460…"
          />
        </label>
        <label>
          守密人私密笔记
          <textarea
            rows={3}
            maxLength={16000}
            value={form.keeperNotes}
            onChange={(e) => update("keeperNotes", e.target.value)}
            placeholder="仅本剧本守密人可见"
          />
        </label>
        {!scenario && (
          <label>
            可见范围
            <select
              aria-label="可见范围"
              value={form.visibility}
              disabled={busy}
              onChange={(e) => {
                if (e.target.value === "unlisted") setPassword("");
                update("visibility", e.target.value);
              }}
            >
              <option value="public">公开 · 在大厅展示</option>
              <option value="unlisted" disabled={!social}>
                非公开
              </option>
            </select>
            {!social && (
              <small>尚未确认服务器支持非公开调查，请刷新或升级服务器。不会自动改为公开。</small>
            )}
          </label>
        )}
        {unlisted ? (
          <p className="abyss-muted" role="status">
            非公开调查只接受好友邀请或邀请码报名，不在大厅展示。开桌后不能改为公开或移交主持。
            {!scenario && "已清空房间密码。"}
          </p>
        ) : (
          <label>
            {scenario?.private ? "新的房间密码（留空则保持不变）" : "房间密码（选填）"}
            <input
              type="password"
              autoComplete="new-password"
              minLength={4}
              maxLength={64}
              value={password}
              disabled={clearPassword}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="公开 · 需密码，受邀玩家也需输入"
            />
          </label>
        )}
        {!unlisted && scenario?.private && (
          <label className="abyss-check">
            <input
              type="checkbox"
              checked={clearPassword}
              onChange={(e) => setClearPassword(e.target.checked)}
            />
            取消房间密码，仍在大厅展示
          </label>
        )}
        <CocConflict
          fields={draft.conflicts.map((k) => ({
            label: scenarioLabels[k] ?? k,
            latest: k === "startMode" ? null : start[k as keyof typeof start],
          }))}
          keepMine={draft.keepMine}
          takeLatest={draft.takeLatest}
        />
        <CocError error={error} />
        <button className="abyss-primary" disabled={busy || blocked || draft.conflicts.length > 0}>
          {busy
            ? "正在提交…"
            : scenario
              ? "保存剧本"
              : unlisted
                ? "创建非公开调查"
                : "发布调查启事"}
        </button>
      </form>
    </CocModal>
  );
}
export function CocScenarioDetail() {
  const { id } = useParams();
  const { sessionGen, user } = useAuth();
  return id ? <ScenarioDetail key={`${sessionGen}:${user?.id}:${id}`} id={id} /> : null;
}

function CopyNotice({ participant }: { participant: Scenario["participants"][number] }) {
  const { characterId, characterName } = participant;
  const { data: card, error } = useCoc<Card>("/characters/" + characterId);
  return (
    <p className="abyss-review-summary" role="status">
      本桌使用独立副本 <Link to={`/coc/characters/${characterId}`}>「{characterName}」</Link>
      （档案 {characterId.slice(0, 6).toUpperCase()}）。
      {card?.id === characterId && !card.portrait && "副本暂无头像，请打开新卡重新上传。"}
      {error && "暂时无法确认头像，若未带入请打开新卡重新上传。"}
    </p>
  );
}

type ScenarioAction =
  | [path: "start"]
  | [path: "leave", body: { version: number; characterId: string } | undefined]
  | [path: "join", body: JoinIntent];

function ScenarioDetail({ id }: { id: string }) {
  const { user, meLoaded, sessionGen } = useAuth(),
    navigate = useNavigate();
  const { state } = useLocation();
  const [inviteOnCreate] = useState(state?.inviteOnCreate === true);
  useEffect(() => {
    if (state?.inviteOnCreate) navigate(".", { replace: true, state: null });
  }, [navigate, state]);
  const { moduleById } = usePlatform();
  const capabilities = moduleById("coc7")?.capabilities;
  const enrollment = capabilities?.includes("coc7.enrollment-v1");
  const canCopy = !!capabilities?.includes("coc7.copy-enrollment-v1");
  const {
    data: s,
    error: loadError,
    refused,
    refresh,
    setData,
  } = useCoc<Scenario>("/scenarios/" + id);
  const [dismiss, setDismiss] = useState<DismissTarget | null>(null);
  const [dismissed, setDismissed] = useState<{ name: string; version: number } | null>(null);
  const [edit, setEdit] = useState(false),
    [review, setReview] = useState<{
      participant: Scenario["participants"][number];
      version: number;
    } | null>(null),
    [join, setJoin] = useState(false),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  // An unrelated roster change can remount the picker. Keep the pending key (which
  // may include a password) in memory only, scoped to this user, session and table.
  const pendingCopy = useRef<PendingCopy>(null);
  const participant =
    s && Array.isArray(s.participants)
      ? s.participants.find((p) => p.userId === user?.id)
      : undefined;
  const otherActive = s?.status === "active" && s.keeperId !== user?.id && !participant;
  useScenarioListRefresh(() => void refresh(), 4000, id, otherActive ? 4000 : 60000);
  const seatedCard = participant?.characterId;
  useEffect(() => {
    // The roster can confirm a seat before (or instead of) the POST response.
    if (!seatedCard) return;
    pendingCopy.current = null;
    setJoin(false);
    setError("");
  }, [seatedCard]);
  if (refused || (s && (!Array.isArray(s.participants) || !canViewCocScenario(s, user?.id))))
    return (
      <>
        <Link to="/coc/scenarios" className="abyss-back">
          <ArrowLeft size={15} /> 返回调查启事
        </Link>
        <CocError error="找不到这次调查，或当前账号无权查看。" />
      </>
    );
  if (!s || s.id !== id) return <CocError error={loadError} />;
  const own = isCocScenarioKeeper(s, user?.id);
  const recruiting = meLoaded && !!user && !loadError && s.status === "recruiting";
  const reviewing = review && s.participants.find((p) => p.userId === review.participant.userId);
  const observer = isCocScenarioObserver(s, user);
  const platformGm = isPlatformGm(user);
  async function action(...[path, body]: ScenarioAction) {
    const copying = path === "join" && body.copy;
    if (submitting.current || !isCurrentSession(sessionGen) || (copying && !canCopy)) return;
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      if (path !== "join") pendingCopy.current = null;
      const request = path === "join" ? joinRequest(body, pendingCopy) : body;
      const updated = await post<Scenario>("/coc7/scenarios/" + id + "/" + path, request);
      if (!isCurrentSession(sessionGen)) return;
      pendingCopy.current = null;
      setJoin(false);
      if (path === "leave" && s?.visibility === "unlisted") {
        navigate("/coc/scenarios?scope=mine", { replace: true });
        return;
      }
      if (path === "join" && updated?.id === id) {
        setData((prev) => (prev && prev.version >= updated.version ? prev : updated));
        return;
      }
      await refresh();
      if (path === "start" && isCurrentSession(sessionGen)) navigate("/coc/rooms/" + id);
    } catch (e) {
      if (!isCurrentSession(sessionGen) || (copying && !pendingCopy.current)) return;
      setError(joinFailure(e, pendingCopy));
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }
  const room = (own || participant || observer) && s.status !== "recruiting";
  return (
    <>
      <Link to="/coc/scenarios" className="abyss-back">
        <ArrowLeft size={15} />
        返回调查启事
      </Link>
      <section className="abyss-scenario-header">
        <span className={"abyss-tag " + s.status}>{statusLabel[s.status]}</span>
        {s.visibility === "unlisted" ? (
          <span className="abyss-tag">非公开</span>
        ) : (
          s.private && <span className="abyss-tag">公开 · 需密码</span>
        )}
        <h1>{s.title}</h1>
        <p>
          {s.era} · 守密人 {s.keeperName}
        </p>
        <div className="abyss-actions">
          {s.status === "recruiting" &&
            s.id === id &&
            !loadError &&
            user &&
            (own || participant) && (
              <InvestigationTools
                key={`${s.id}:${user.id}:${own}:${participant?.characterId}`}
                scenario={s}
                me={user.id}
              />
            )}
          {own && recruiting && (
            <>
              <InviteControls
                tableId={s.id}
                defaultOpen={inviteOnCreate}
                onClose={() => void refresh()}
              />
              <button onClick={() => setEdit(true)}>编辑剧本</button>
              <button
                className="abyss-primary"
                disabled={busy || !s.canStart}
                onClick={() => void action("start")}
              >
                <Play size={17} />
                开场
              </button>
            </>
          )}
          {!own &&
            recruiting &&
            (participant ? (
              <button
                disabled={busy}
                onClick={() =>
                  void action(
                    "leave",
                    enrollment
                      ? { version: s.version, characterId: participant.characterId }
                      : undefined,
                  )
                }
              >
                退出报名 · {participant.characterName}
              </button>
            ) : (
              <button
                className="abyss-primary"
                disabled={busy}
                onClick={() => {
                  setError("");
                  setJoin(true);
                }}
              >
                选择调查员并加入
                <ArrowUpRight size={17} />
              </button>
            ))}
          {room && (
            <Link className="abyss-primary" to={"/coc/rooms/" + s.id}>
              {s.status === "completed"
                ? "回看调查记录"
                : observer
                  ? "旁观调查现场"
                  : "进入调查现场"}
              <ArrowUpRight size={17} />
            </Link>
          )}
          {platformGm && s.visibility !== "unlisted" && s.status !== "completed" && (
            <Link to={`/workspace/grants?module=coc7&tableId=${encodeURIComponent(s.id)}`}>
              移交主持
            </Link>
          )}
        </div>
      </section>
      <CocError error={loadError || (join ? "" : error)} />
      {recruiting && participant && s.visibility === "unlisted" && (
        <p className="abyss-muted">已报名。退出后如需再次报名，请使用有效邀请码或新的好友邀请。</p>
      )}
      {recruiting && participant?.copied && (
        <CopyNotice key={participant.characterId} participant={participant} />
      )}
      {own && recruiting && dismissed?.version === s.version && (
        <p className="abyss-review-summary" role="status">
          已清退「{dismissed.name}」的报名，席位已释放。
          {s.visibility === "unlisted" && "旧邀请码已失效，如需补人请重新生成并分享。"}
        </p>
      )}
      {enrollment && recruiting && !own && participant && (
        <EnrollmentNotice scenario={s} participant={participant} />
      )}
      {s.status === "recruiting" && s.participants.length > 0 && (
        <p className="abyss-review-summary">
          角色卡审核：
          {s.participants.filter((p) => p.review?.status === "approved").length} /{" "}
          {s.participants.length} 已通过。所有参与角色卡的当前版本通过审核后，由 KP 手动开场。
        </p>
      )}
      <div className="abyss-detail-grid">
        <div>
          <section className="abyss-panel">
            <small>THE BEGINNING</small>
            <h2>事件的开端</h2>
            <p className="abyss-prose">{s.summary || "尚未公开更多线索。"}</p>
          </section>
          <section className="abyss-panel">
            <small>CHARACTER GUIDELINES</small>
            <h2>人物准备</h2>
            <p>
              <span className="abyss-tag">
                {s.pointBuy ? `购点上限 ${s.pointCap}` : "仅限随机属性卡"}
              </span>
            </p>
            <p className="abyss-prose">{s.recommendation || "守密人尚未指定加点建议。"}</p>
            {!own && s.status === "recruiting" && (
              <Link to={"/coc/characters/new?scenario=" + s.id}>
                为本剧本创建新人物 <ArrowUpRight size={15} />
              </Link>
            )}
          </section>
          {own && s.status !== "completed" && (
            <NpcPanel scenarioId={s.id} active={s.status === "active"} />
          )}
          {own && s.keeperNotes && (
            <section className="abyss-panel keeper">
              <small>KEEPER'S EYES ONLY</small>
              <h2>守密人私密笔记</h2>
              <p className="abyss-prose">{s.keeperNotes}</p>
            </section>
          )}
        </div>
        <aside>
          <section className="abyss-panel">
            <h3>
              <CalendarDays size={18} />
              调查安排
            </h3>
            <p>{s.scheduledAt || "开场时间待定"}</p>
            <p>
              人数 {s.participants.length} / {s.capacity}
            </p>
          </section>
          <section className="abyss-panel">
            <h3>
              <Users size={18} />
              同行者
            </h3>
            {participant && (
              <div className="abyss-actions">
                守密人 {s.keeperName} <AddFriend tableId={s.id} userId={s.keeperId} />
              </div>
            )}
            {s.participants.map((p) => (
              <div className="abyss-roster" key={p.userId}>
                <span>{p.characterName.slice(0, 1)}</span>
                <div>
                  {own && s.status === "completed" ? (
                    <Link to={`/coc/rooms/${s.id}`}>
                      {p.characterName} · {s.snapshotStatus === "frozen" ? "结团快照" : "回看记录"}
                    </Link>
                  ) : own ? (
                    <Link to={"/coc/characters/" + p.characterId}>{p.characterName}</Link>
                  ) : (
                    <b>{p.characterName}</b>
                  )}
                  <small>{p.displayName}</small>
                  {(own || participant) && p.userId !== user?.id && (
                    <AddFriend tableId={s.id} userId={p.userId} />
                  )}
                  {p.copied && <span className="abyss-tag">独立副本</span>}
                  <span className={"abyss-tag review-" + (p.review?.status ?? "pending")}>
                    {reviewLabel[p.review?.status ?? "pending"]}
                  </span>
                  {(own || p.userId === user?.id) &&
                    p.review?.note &&
                    (own ||
                      !enrollment ||
                      !recruiting ||
                      p.review.status !== "changes_requested") && (
                      <p className="abyss-review-note">{p.review.note}</p>
                    )}
                  {own && recruiting && (
                    <div className="abyss-actions">
                      <button onClick={() => setReview({ participant: p, version: s.version })}>
                        审核角色卡
                      </button>
                      {enrollment && (
                        <button
                          className="abyss-danger"
                          disabled={busy}
                          onClick={() => {
                            setDismissed(null);
                            setDismiss({ participant: p, version: s.version });
                          }}
                        >
                          清退报名
                        </button>
                      )}
                    </div>
                  )}
                  {p.userId === user?.id && s.status === "recruiting" && (
                    <Link to={"/coc/characters/" + p.characterId}>查看报名卡 ↗</Link>
                  )}
                </div>
              </div>
            ))}
            {!s.participants.length && <p className="abyss-muted">等待第一位调查员。</p>}
          </section>
        </aside>
      </div>
      {edit && own && recruiting && (
        <ScenarioForm
          scenario={s}
          close={() => setEdit(false)}
          saved={() => {
            setEdit(false);
            void refresh();
          }}
        />
      )}
      {dismiss && enrollment && own && recruiting && (
        <EnrollmentDismiss
          scenario={s}
          target={dismiss}
          close={() => setDismiss(null)}
          refresh={() => void refresh()}
          saved={(updated) => {
            setData((prev) => (prev && prev.version >= updated.version ? prev : updated));
            setDismissed({ name: dismiss.participant.characterName, version: updated.version });
            setDismiss(null);
            void refresh();
          }}
        />
      )}
      {review &&
        own &&
        recruiting &&
        (review.version === s.version &&
        reviewing?.characterId === review.participant.characterId &&
        reviewing.currentCardVersion === review.participant.currentCardVersion ? (
          <CardReview
            scenario={s}
            participant={review.participant}
            close={() => setReview(null)}
            saved={() => {
              setReview(null);
              void refresh();
            }}
          />
        ) : (
          <CocModal title="报名信息已更新" close={() => setReview(null)}>
            <p>剧本、报名名单或角色卡已变化，请重新选择当前报名卡进行审核。</p>
            <button onClick={() => setReview(null)}>返回名单</button>
          </CocModal>
        ))}
      {join && user && recruiting && !own && !participant && (
        <HistoryJoin
          key={`${user.id}:${s.id}:${s.version}:${canCopy}`}
          scenario={s}
          canCopy={canCopy}
          busy={busy}
          error={error}
          close={() => {
            if (submitting.current) return;
            setError("");
            setJoin(false);
          }}
          submit={(body) => void action("join", body)}
        />
      )}
    </>
  );
}
