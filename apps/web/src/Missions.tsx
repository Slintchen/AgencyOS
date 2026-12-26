import { useMissionUpdates } from "./missionEvents";
import { useEffect, useRef, useState } from "react";
import type { ChangeEvent, FormEvent, ReactNode } from "react";
import { Link, useLocation, useParams, useSearchParams } from "react-router-dom";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  CalendarDays,
  Check,
  CheckCheck,
  ClipboardList,
  FileText,
  Plus,
  RefreshCw,
  Users,
} from "lucide-react";
import { ApiError, dateTime, missionStates, missionTypes, taApi, taPatch, taPost } from "./api";
import type { Mission } from "./api";
import { useEmployee, useCompany } from "./Company";
import {
  canLaunchModule,
  isMissionHost,
  isMissionObserver,
  isMissionParticipant,
  isPlatformGm,
} from "./platform/permissions";
import { Empty } from "./agency/Empty";
import { clearDraft, useDraftBusy, useDraftScope, useDraftState } from "./drafts";
import { DraftNotice, Loading, Modal, Notice, PageHeading } from "./ui";
import { useResource } from "./useResource";
const newMission = {
  code: "",
  name: "",
  type: Object.keys(missionTypes)[0],
  scheduledAt: "",
  summary: "",
  capacity: "4",
  gmNotes: "",
};
function CreateMission({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) {
  const scope = useDraftScope("mission:new");
  const [form, setForm] = useDraftState(scope, "form", newMission);
  const bind = (name: keyof typeof newMission) => ({
    name,
    value: form[name],
    onChange: (e: ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
      setForm((previous) => ({ ...previous, [name]: e.target.value })),
  });
  const [error, setError] = useState("");
  const [busy, setBusy] = useDraftBusy(scope);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await taPost("/missions", {
        ...form,
        scheduledAt: new Date(form.scheduledAt).toISOString(),
        capacity: Number(form.capacity),
      });
      clearDraft(scope);
      onCreated();
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      title="发布外勤任务"
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <form className="form-grid" onSubmit={submit}>
        <div className="span-2 draft-slot">
          <DraftNotice scope={scope} locked={busy} />
        </div>
        <label>
          任务代号
          <input {...bind("code")} placeholder="例如：TA-001" required maxLength={40} />
        </label>
        <label>
          任务名称
          <input {...bind("name")} placeholder="为本次行动命名" required maxLength={100} />
        </label>
        <label>
          任务类型
          <select {...bind("type")}>
            {Object.entries(missionTypes).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
        <label>
          人数上限
          <input type="number" {...bind("capacity")} min={1} max={20} required />
        </label>
        <label className="span-2">
          任务时间
          <input type="datetime-local" {...bind("scheduledAt")} required />
        </label>
        <label className="span-2">
          公开任务简介
          <textarea
            {...bind("summary")}
            rows={4}
            placeholder="向特工说明已知情况、行动地点与任务目标。"
            required
            maxLength={5000}
          />
        </label>
        <label className="span-2">
          总经理内部备注
          <textarea
            {...bind("gmNotes")}
            rows={3}
            placeholder="仅管理层可见，不会展示在员工任务栏。"
            maxLength={10000}
          />
        </label>
        {error && (
          <div className="span-2">
            <Notice>{error}</Notice>
          </div>
        )}
        <div className="form-actions span-2">
          <button type="button" className="button secondary" disabled={busy} onClick={onClose}>
            取消
          </button>
          <button className="button primary" disabled={busy}>
            {busy ? "正在发布…" : "发布任务"}
            <ArrowUpRight size={17} />
          </button>
        </div>
      </form>
    </Modal>
  );
}
export function Missions() {
  const { user, meLoaded, refreshMe } = useEmployee();
  const company = useCompany();
  const gm = isPlatformGm(user);
  const canLaunch = canLaunchModule(user, meLoaded, "ta");
  const base = gm ? "/gm" : "/app";
  const { data, loading, error, reload } = useResource<Mission[]>("/ta/missions");
  useMissionUpdates(reload);
  const [filter, setFilter] = useState("all");
  const [create, setCreate] = useState(false);
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const createRequested = searchParams.get("create") === "1";
  const scrolled = useRef("");
  const targetId = location.hash.startsWith("#mission-")
    ? location.hash.slice("#mission-".length)
    : "";
  const [target, setTarget] = useState<{
    id: string;
    loading: boolean;
    mission?: Mission;
    error?: string;
  } | null>(null);
  const [targetRetry, setTargetRetry] = useState(0);
  useEffect(() => {
    if (loading || !data) return;
    if (!targetId || data.some((m) => m.id === targetId)) {
      setTarget(null);
      return;
    }
    let live = true;
    setTarget({ id: targetId, loading: true });
    taApi<Mission>(`/missions/${encodeURIComponent(targetId)}`)
      .then((mission) => {
        if (live) setTarget({ id: targetId, loading: false, mission });
      })
      .catch((failure) => {
        if (live)
          setTarget({
            id: targetId,
            loading: false,
            error:
              failure instanceof ApiError && failure.status === 404
                ? "任务不存在，或您没有查看权限。"
                : (failure as Error).message,
          });
      });
    return () => {
      live = false;
    };
  }, [targetId, loading, data, targetRetry]);
  const targetDetail = target?.id === targetId ? target : null;
  const linkedMission = targetDetail?.mission;

  useEffect(() => {
    if (!canLaunch || !createRequested) return;
    setCreate(true);
    setSearchParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        next.delete("create");
        return next;
      },
      { replace: true },
    );
  }, [canLaunch, createRequested, setSearchParams]);
  useEffect(() => {
    if (targetId) setFilter("all");
  }, [targetId, location.key]);
  useEffect(() => {
    const key = location.key + location.hash;
    if (loading || !data || !location.hash.startsWith("#mission-") || scrolled.current === key)
      return;
    const card = document.getElementById(location.hash.slice(1));
    if (card) {
      card.scrollIntoView({ block: "center" });
      scrolled.current = key;
    }
  }, [data, loading, location.key, location.hash, filter, linkedMission]);
  const [actionError, setActionError] = useState("");
  const [busy, setBusy] = useState("");
  const [ending, setEnding] = useState<Mission | null>(null);
  const missions =
    linkedMission && !data?.some((m) => m.id === linkedMission.id)
      ? [linkedMission, ...(data ?? [])]
      : (data ?? []);
  const assigned = (m: Mission) => isMissionParticipant(m, user?.id);
  const hosting = (m: Mission) => isMissionHost(m, user?.id);
  const filtered = missions.filter(
    (m) =>
      filter === "all" || (filter === "mine" && (assigned(m) || hosting(m))) || filter === m.status,
  );
  async function action(m: Mission, act: string) {
    setBusy(m.id);
    setActionError("");
    try {
      await taPost(`/missions/${m.id}/${act}`);
      await reload();
      setEnding(null);
    } catch (e) {
      setActionError((e as Error).message);
    } finally {
      setBusy("");
    }
  }
  return (
    <>
      <PageHeading
        overline={gm ? "任务调度" : "外勤任务"}
        title={gm ? "每一项任务，都在掌握之中。" : "今天，世界需要您的帮助。"}
      >
        {canLaunch && (
          <button className="button primary" onClick={() => setCreate(true)}>
            <Plus size={18} />
            发布任务
          </button>
        )}
        <Link to={`${base}/character`} className="button secondary">
          查看我的档案 <ArrowUpRight size={17} />
        </Link>
      </PageHeading>
      <div className="dashboard-summary">
        <div>
          <small>{gm ? "已发布任务" : "可领取任务"}</small>
          <b>
            {missions
              .filter((m) => m.status === "published")
              .length.toString()
              .padStart(2, "0")}
          </b>
        </div>
        <div>
          <small>{gm ? "进行中的外勤" : "我的进行中任务"}</small>
          <b>
            {missions
              .filter((m) => m.status === "active" && (gm || assigned(m) || hosting(m)))
              .length.toString()
              .padStart(2, "0")}
          </b>
        </div>
        <div>
          <small>待提交 / 审阅报告</small>
          <b>
            {missions
              .filter((m) => m.status === "awaiting_reports" && (gm || assigned(m) || hosting(m)))
              .length.toString()
              .padStart(2, "0")}
          </b>
        </div>
        <p>
          <span className="tiny-triangle" />
          请记住：
          <br />
          一切正常，始于您的工作。
        </p>
      </div>
      <div className="list-toolbar">
        <div className="tabs">
          <button className={filter === "all" ? "active" : ""} onClick={() => setFilter("all")}>
            全部任务
          </button>
          <button
            className={filter === "published" ? "active" : ""}
            onClick={() => setFilter("published")}
          >
            待出发
          </button>
          <button className={filter === "mine" ? "active" : ""} onClick={() => setFilter("mine")}>
            与我有关
          </button>
          <button
            className={filter === "awaiting_reports" ? "active" : ""}
            onClick={() => setFilter("awaiting_reports")}
          >
            任务报告
          </button>
        </div>
        <button className="icon-button" aria-label="刷新任务" onClick={() => reload()}>
          <RefreshCw size={17} />
        </button>
      </div>
      {error && (
        <Notice>
          {error}
          <button className="inline-action" onClick={() => reload()}>
            重试
          </button>
        </Notice>
      )}
      {actionError && <Notice>{actionError}</Notice>}
      {targetDetail?.error && (
        <Notice>
          无法打开指定任务：{targetDetail.error}
          <button className="inline-action" onClick={() => setTargetRetry((n) => n + 1)}>
            重试
          </button>
        </Notice>
      )}
      {targetDetail?.loading && <p role="status">正在调取指定任务…</p>}
      {loading ? (
        <Loading />
      ) : !filtered.length ? (
        <Empty title="暂无符合条件的任务">
          {canLaunch
            ? "发布一项任务，您的外勤团队就可以主动领取。"
            : "请保持待命。总经理发布新任务后，将在此处显示。"}
        </Empty>
      ) : (
        <div className="mission-grid">
          {filtered.map((m) => {
            const isHost = hosting(m);
            const isParticipant = assigned(m);
            const isObserver = isMissionObserver(m, user);
            const pendingSettlement = m.settlementApproval?.status === "pending";
            return (
              <article className="mission-card" id={`mission-${m.id}`} key={m.id}>
                <div className="mission-card-top">
                  <span className="mission-code">{m.code}</span>
                  <span className={`status-tag ${m.status}`}>
                    {pendingSettlement
                      ? "待平台 GM 确认结算"
                      : (missionStates[m.status] ?? m.status)}
                  </span>
                </div>
                <small>
                  {missionTypes[m.type] ?? m.type}
                  {isHost && !gm ? " · 本局主持" : isObserver ? " · 平台 GM 旁观" : ""}
                </small>
                <h2>{m.name}</h2>
                <p className="mission-summary">{m.summary}</p>
                <div className="mission-meta">
                  <span>
                    <CalendarDays size={15} />
                    {dateTime(m.scheduledAt)}
                  </span>
                  <span>
                    <Users size={15} />
                    {m.participantIds?.length ?? 0} / {m.capacity} 名特工
                  </span>
                </div>
                {m.participants && m.participants.length > 0 && (
                  <div className="participant-line">
                    已领取：{m.participants.map((p) => p.displayName).join("、")}
                  </div>
                )}
                <div className="mission-actions">
                  {isHost && (
                    <>
                      {m.status === "published" && (
                        <button
                          className="button primary small"
                          disabled={busy === m.id}
                          onClick={() => action(m, "start")}
                        >
                          开始任务 <ArrowRight size={15} />
                        </button>
                      )}
                      {m.status === "active" && (
                        <button
                          className="button secondary small"
                          onClick={() => {
                            setActionError("");
                            setEnding(m);
                          }}
                        >
                          结束任务
                        </button>
                      )}
                      {m.roomId && (
                        <Link className="button secondary small" to={`/field/${m.roomId}`}>
                          外勤界面 <ArrowUpRight size={15} />
                        </Link>
                      )}
                      {["awaiting_reports", "completed"].includes(m.status) && (
                        <Link
                          className="button secondary small"
                          to={`${base}/missions/${m.id}/reports`}
                        >
                          {pendingSettlement ? "查看待确认结算" : "审阅报告"} <FileText size={15} />
                        </Link>
                      )}
                    </>
                  )}
                  {!isHost && (
                    <>
                      {m.status === "published" &&
                        (isParticipant ? (
                          <>
                            <span className="joined-label">
                              <Check size={15} />
                              已加入任务
                            </span>
                            <button
                              className="button secondary small"
                              disabled={busy === m.id}
                              onClick={() => action(m, "leave")}
                            >
                              退出
                            </button>
                          </>
                        ) : (
                          <button
                            className="button primary small"
                            disabled={
                              busy === m.id || (m.participantIds?.length ?? 0) >= m.capacity
                            }
                            onClick={() => action(m, "join")}
                          >
                            {(m.participantIds?.length ?? 0) >= m.capacity
                              ? "人数已满"
                              : "领取任务"}
                            <ArrowUpRight size={15} />
                          </button>
                        ))}
                      {isParticipant && m.roomId && (
                        <Link className="button primary small" to={`/field/${m.roomId}`}>
                          {m.status === "active" ? "进入外勤界面" : "查看外勤记录"}
                          <ArrowUpRight size={15} />
                        </Link>
                      )}
                      {isParticipant && ["awaiting_reports", "completed"].includes(m.status) && (
                        <Link
                          className="button secondary small"
                          to={`${base}/missions/${m.id}/report`}
                        >
                          {m.status === "completed" ? "查看报告" : "提交任务报告"}
                          <ClipboardList size={15} />
                        </Link>
                      )}
                    </>
                  )}
                  {gm && !isHost && pendingSettlement && (
                    <Link className="button primary small" to={`/gm/missions/${m.id}/reports`}>
                      审核结算方案 <CheckCheck size={15} />
                    </Link>
                  )}
                  {isObserver && m.roomId && (
                    <Link className="button secondary small" to={`/field/${m.roomId}`}>
                      旁观外勤 <ArrowUpRight size={15} />
                    </Link>
                  )}
                  {isObserver &&
                    !pendingSettlement &&
                    ["awaiting_reports", "completed"].includes(m.status) && (
                      <Link className="button secondary small" to={`/gm/missions/${m.id}/reports`}>
                        查看报告 <FileText size={15} />
                      </Link>
                    )}
                  {gm && company?.id === "hq" && m.status !== "completed" && (
                    <Link
                      className="button secondary small"
                      to={`/workspace/grants?module=ta&tableId=${encodeURIComponent(m.id)}`}
                    >
                      移交主持
                    </Link>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
      {create && (
        <CreateMission
          onClose={() => setCreate(false)}
          onCreated={() => {
            void refreshMe();
            void reload();
          }}
        />
      )}{" "}
      {ending && (
        <Modal title="结束本次外勤？" onClose={() => setEnding(null)}>
          <p>
            <strong>
              外勤主持 · {ending.code} / {ending.name}
            </strong>
          </p>
          <p>
            仅暂停请选「继续外勤」，从通讯室点「今晚先停」。正式收场不能恢复外勤，但不会结束其他任务或整个战役。
          </p>
          <p>
            房间记录保留并转为只读。通讯与掷骰可按权限导出 TXT 或
            JSON，图片只留引用，不含原图。所有参与特工需要提交任务报告；完成审阅后再统一结算，本次不会自动发奖。
          </p>
          {actionError && <Notice>{actionError}</Notice>}
          <div className="form-actions">
            <button className="button secondary" onClick={() => setEnding(null)}>
              继续外勤
            </button>
            <button
              className="button primary"
              disabled={busy === ending.id}
              onClick={() => action(ending, "complete")}
            >
              结束并收取报告
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}

const outcomes: Record<string, string> = {
  captured: "已收容",
  neutralized: "已中和",
  escaped: "已逃脱",
  other: "其他",
};
function ChaosComparison({ reported, actual }: { reported?: number; actual?: number | null }) {
  const difference = reported != null && actual != null ? reported - actual : null;
  return (
    <div className={`chaos-comparison ${difference ? "mismatch" : ""}`}>
      <span>
        特工填报 <b>{reported ?? "未填报"}</b>
      </span>
      <span>
        结束时实值 <b>{actual ?? "未留存"}</b>
      </span>
      {difference !== null && (
        <span>
          {difference === 0 ? "数值一致" : `差额 ${difference > 0 ? "+" : ""}${difference}`}
        </span>
      )}
    </div>
  );
}

function DraftNumber({ scope, name, max }: { scope: string; name: string; max: number }) {
  const [value, setValue] = useDraftState(scope, name, "0");
  return (
    <input
      type="number"
      name={name}
      min={0}
      max={max}
      value={value}
      onChange={(e) => setValue(e.target.value)}
    />
  );
}
function DraftSelect({
  scope,
  name,
  initial,
  children,
}: {
  scope: string;
  name: string;
  initial: string;
  children: ReactNode;
}) {
  const [value, setValue] = useDraftState(scope, name, initial);
  return (
    <select name={name} value={value} onChange={(e) => setValue(e.target.value)}>
      {children}
    </select>
  );
}

const reportQualities: Record<string, string> = {
  complete: "完整（每人 +3 嘉奖）",
  exemplary: "典范（每人 +6 嘉奖）",
  incomplete: "不完整 / 不准确（+0）",
};

export function Reports() {
  const { id } = useParams();
  const { user } = useEmployee();
  const platformGm = isPlatformGm(user);
  const base = platformGm ? "/gm" : "/app";
  const [searchParams] = useSearchParams();
  const requestedPlayer = searchParams.get("player") ?? "";
  const mission = useResource<Mission>(`/ta/missions/${id}`);
  const reports = useResource<any[]>(`/ta/missions/${id}/reports`);
  const [selected, setSelected] = useState("");
  const [note, setNote] = useState("");
  const [rejectNote, setRejectNote] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [showFinalize, setShowFinalize] = useState(false);
  const settlement = useDraftScope(`settlement:${id}`);
  const [busy, setBusy] = useDraftBusy(settlement);
  useEffect(() => {
    setSelected(requestedPlayer);
  }, [id, requestedPlayer]);
  const selectedPlayer = selected || reports.data?.[0]?.playerId;
  const report = reports.data?.find((r) => r.playerId === selectedPlayer);
  useEffect(() => {
    setNote(report?.reviewNote ?? "");
  }, [report?.id, report?.reviewNote]);
  const isHost = isMissionHost(mission.data, user?.id);
  const pendingSettlement = mission.data?.settlementApproval?.status === "pending";
  const rejectedReview = mission.data?.settlementReview;
  async function review(status: string) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await taPatch(`/missions/${id}/reports/${report.playerId}/review`, { status, note });
      await reports.reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function finalize(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    const d = new FormData(e.currentTarget);
    try {
      const updated = await taPost<Mission>(`/missions/${id}/finalize`, {
        outcome: d.get("outcome"),
        reportQuality: d.get("reportQuality"),
        finalGrade: d.get("finalGrade"),
        looseEnds: Number(d.get("looseEnds")),
        additionalAwards: (mission.data?.participants ?? []).map((p) => ({
          playerId: p.id,
          commendations: Number(d.get(`c-${p.id}`) || 0),
          demerits: Number(d.get(`d-${p.id}`) || 0),
          growth: Object.fromEntries(
            ["competency", "reality", "anomaly"].map((track) => [
              track,
              Number(d.get(`g-${track}-${p.id}`) || 0),
            ]),
          ),
        })),
      });
      clearDraft(settlement);
      setShowFinalize(false);
      await mission.reload();
      if (updated?.settlementApproval?.status === "pending") {
        setNotice("结算方案已提交，等待平台 GM 审核确认后发奖并归档。");
      } else {
        setNotice("任务已完成结算并归档。");
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function approveSettlement() {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await taPost(`/missions/${id}/settlement/approve`);
      await mission.reload();
      setNotice("已核准结算方案并归档任务。");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function rejectSettlement(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!rejectNote.trim()) {
      setError("请填写退回结算方案的说明。");
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await taPost(`/missions/${id}/settlement/reject`, { note: rejectNote.trim() });
      setRejectNote("");
      await mission.reload();
      setNotice("已退回结算方案，临时总经理可修改后重新提交。");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const approved = (reports.data ?? []).filter((r) => r.reviewStatus === "approved").length;
  const participantNames = new Map(
    (mission.data?.participants ?? []).map((p) => [p.id, p.displayName]),
  );
  return (
    <>
      <Link className="back-link" to={`${base}/missions`}>
        <ArrowLeft size={15} />
        返回任务列表
      </Link>
      <PageHeading
        overline={`报告审阅 / ${mission.data?.code ?? ""}`}
        title={mission.data?.name ?? "任务报告审阅"}
      >
        {isHost && mission.data?.status === "awaiting_reports" && !pendingSettlement && (
          <button
            className="button primary"
            disabled={approved !== (mission.data?.participantIds?.length ?? 0) || !approved}
            onClick={() => {
              setError("");
              setShowFinalize(true);
            }}
          >
            <CheckCheck size={18} />
            {platformGm ? "统一结算" : "提交结算方案"}
          </button>
        )}
      </PageHeading>
      {error && <Notice>{error}</Notice>}
      {notice && <Notice kind="success">{notice}</Notice>}
      {mission.error || reports.error ? (
        <Notice>{mission.error || reports.error}</Notice>
      ) : mission.loading || reports.loading ? (
        <Loading />
      ) : (
        <>
          {rejectedReview?.status === "rejected" &&
            !pendingSettlement &&
            mission.data?.status === "awaiting_reports" && (
              <Notice kind="info">
                平台 GM 已退回上次结算方案：{rejectedReview.note}
                {isHost ? " 请核对并重新提交结算方案。" : ""}
              </Notice>
            )}
          {pendingSettlement && mission.data?.settlementApproval && (
            <section className="panel" style={{ marginBottom: "1.25rem" }}>
              <h2>待平台 GM 确认的结算方案</h2>
              <p className="muted">
                提交时间：{dateTime(mission.data.settlementApproval.submittedAt)} ·{" "}
                {platformGm
                  ? "核准后将立即向参与特工发放嘉奖、处分与成长并归档任务。"
                  : "已提交给平台 GM 审核，确认后才会发放奖励并归档。"}
              </p>
              <dl className="report-fields">
                <div>
                  <dt>最终结果</dt>
                  <dd>
                    {outcomes[mission.data.settlementApproval.plan.outcome] ??
                      mission.data.settlementApproval.plan.outcome}
                  </dd>
                </div>
                <div>
                  <dt>报告质量</dt>
                  <dd>
                    {reportQualities[mission.data.settlementApproval.plan.reportQuality] ??
                      mission.data.settlementApproval.plan.reportQuality}
                  </dd>
                </div>
                {mission.data.settlementApproval.plan.finalGrade && (
                  <div>
                    <dt>最终评级</dt>
                    <dd>{mission.data.settlementApproval.plan.finalGrade}</dd>
                  </div>
                )}
                {mission.data.settlementApproval.plan.looseEnds !== undefined && (
                  <div>
                    <dt>核定松散端</dt>
                    <dd>{mission.data.settlementApproval.plan.looseEnds}</dd>
                  </div>
                )}
              </dl>
              {mission.data.settlementApproval.plan.awards &&
                mission.data.settlementApproval.plan.awards.length > 0 && (
                  <div style={{ marginTop: "0.75rem" }}>
                    <h3>拟发放奖惩</h3>
                    <ul style={{ margin: "0.5rem 0 0", paddingLeft: "1.25rem" }}>
                      {mission.data.settlementApproval.plan.awards.map((a) => {
                        const growthSummary = a.growth
                          ? Object.entries(a.growth)
                              .filter(([, n]) => n > 0)
                              .map(([track, n]) => `${track} +${n}`)
                              .join("、")
                          : "";
                        return (
                          <li key={a.playerId}>
                            <b>{participantNames.get(a.playerId) ?? a.playerId}</b>：嘉奖 +
                            {a.commendations}，处分 +{a.demerits}
                            {growthSummary ? `，成长：${growthSummary}` : ""}
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}
              {platformGm && (
                <div style={{ marginTop: "1rem", display: "grid", gap: "0.75rem" }}>
                  <div className="form-actions">
                    <button
                      type="button"
                      className="button primary"
                      disabled={busy}
                      onClick={() => void approveSettlement()}
                    >
                      <CheckCheck size={17} />
                      {busy ? "正在处理…" : "核准并归档结算"}
                    </button>
                  </div>
                  <form onSubmit={rejectSettlement} style={{ display: "grid", gap: "0.5rem" }}>
                    <label>
                      退回说明（退回时必填）
                      <textarea
                        rows={2}
                        maxLength={2000}
                        value={rejectNote}
                        onChange={(e) => setRejectNote(e.target.value)}
                        placeholder="说明需要调整的评级、嘉奖、处分或成长项…"
                      />
                    </label>
                    <div className="form-actions">
                      <button
                        type="submit"
                        className="button secondary"
                        disabled={busy || !rejectNote.trim()}
                      >
                        退回结算方案
                      </button>
                    </div>
                  </form>
                </div>
              )}
            </section>
          )}
          <div className="review-summary">
            <span>
              <b>{reports.data?.length ?? 0}</b> / {mission.data?.participantIds?.length ?? 0}{" "}
              已提交
            </span>
            <span>
              <b>{approved}</b> 已核准
            </span>
            <span>
              {mission.data?.status === "completed"
                ? "本任务已完成结算"
                : pendingSettlement
                  ? "结算方案等待平台 GM 确认"
                  : !isHost
                    ? "仅本局主持可审阅并提交结算"
                    : "全员报告核准后可统一结算"}
            </span>
          </div>
          <div className="review-layout">
            <aside className="review-roster">
              {(mission.data?.participants ?? []).map((p) => {
                const r = reports.data?.find((r) => r.playerId === p.id);
                return (
                  <button
                    key={p.id}
                    className={selectedPlayer === p.id ? "selected" : ""}
                    onClick={() => {
                      setError("");
                      setSelected(p.id);
                    }}
                  >
                    <span>{p.displayName}</span>
                    <small>
                      {!r
                        ? "尚未提交"
                        : r.reviewStatus === "approved"
                          ? "已核准"
                          : r.reviewStatus === "changes_requested"
                            ? "待修改"
                            : "待审阅"}
                    </small>
                  </button>
                );
              })}
            </aside>
            {report ? (
              <div className="panel report-detail">
                <div className="detail-heading">
                  <span className="document-code">A1</span>
                  <div>
                    <h2>{report.playerName}的任务报告</h2>
                    <p className="muted">提交于 {dateTime(report.submittedAt)}</p>
                  </div>
                  <span className="status-tag">{outcomes[report.outcome]}</span>
                </div>
                <ChaosComparison
                  reported={report.reportedChaos}
                  actual={mission.data?.chaosAtEnd}
                />
                {mission.data?.status === "awaiting_reports" &&
                  report.reportedChaos != null &&
                  mission.data.chaosAtEnd != null &&
                  report.reportedChaos !== mission.data.chaosAtEnd && (
                    <p className="muted">混沌池填报值有差异，可在统一结算时核定额外处分。</p>
                  )}
                <dl className="report-fields">
                  {[
                    ["alias", "异常代号"],
                    ["behavior", "行为方式"],
                    ["focus", "焦点"],
                    ["domain", "域界"],
                    ["looseEnds", "松散端数量"],
                    ["narrative", "任务经过"],
                  ].map(([key, label]) => (
                    <div key={key}>
                      <dt>{label}</dt>
                      <dd>{report[key] === 0 ? "0" : report[key] || "未填写"}</dd>
                    </div>
                  ))}
                  {report.otherOutcome && (
                    <div>
                      <dt>其他结果</dt>
                      <dd>{report.otherOutcome}</dd>
                    </div>
                  )}
                  {report.looseEndEntries?.length > 0 && (
                    <div>
                      <dt>松散端明细</dt>
                      <dd>
                        {report.looseEndEntries
                          .map((row: { name: string; count: number; notes: string }) =>
                            [row.name, `×${row.count}`, row.notes].filter(Boolean).join(" · "),
                          )
                          .join("\n")}
                      </dd>
                    </div>
                  )}
                  <div>
                    <dt>可选目标</dt>
                    <dd>
                      {(
                        report.objectiveEntries?.map(
                          (row: { objective: string; reward: string; agent: string }) =>
                            [row.objective, row.reward, row.agent].filter(Boolean).join(" · "),
                        ) ?? report.objectives
                      )
                        ?.filter(Boolean)
                        .join("\n") || "无"}
                    </dd>
                  </div>
                </dl>
                {isHost && mission.data?.status !== "completed" && !pendingSettlement && (
                  <div className="review-actions">
                    <label>
                      审阅意见
                      <textarea
                        rows={3}
                        value={note}
                        onChange={(e) => setNote(e.target.value)}
                        placeholder="给特工留下反馈，或说明需要补充的内容。"
                      />
                    </label>
                    <div className="form-actions">
                      <button
                        className="button secondary"
                        disabled={busy}
                        onClick={() => review("changes_requested")}
                      >
                        退回修改
                      </button>
                      <button
                        className="button primary"
                        disabled={busy}
                        onClick={() => review("approved")}
                      >
                        <Check size={17} />
                        核准报告
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <Empty title={selectedPlayer ? "该特工尚未提交报告" : "尚无已提交的报告"}>
                参与特工提交报告后，将在此处显示。
              </Empty>
            )}
          </div>
        </>
      )}
      {showFinalize && (
        <Modal
          title="核定并归档任务"
          onClose={() => {
            if (!busy) setShowFinalize(false);
          }}
        >
          <form className="form-grid" onSubmit={finalize}>
            <div className="span-2 draft-slot">
              <DraftNotice scope={settlement} locked={busy} />
            </div>
            <p className="span-2 muted">
              {platformGm
                ? "本次结算将对每名参与特工发放一次任务结果奖励与统一报告奖励。结算后任务及报告将归档。"
                : "您当前以临时总经理身份提交结算方案。提交后任务仍保持等待确认状态，待平台 GM 审核核准后才会发放奖励并归档。"}
            </p>
            <label>
              最终任务结果
              <DraftSelect scope={settlement} name="outcome" initial="captured">
                {Object.entries(outcomes).map(([v, l]) => (
                  <option value={v} key={v}>
                    {l}
                  </option>
                ))}
              </DraftSelect>
            </label>
            <label>
              报告质量
              <DraftSelect scope={settlement} name="reportQuality" initial="complete">
                <option value="complete">完整 · 每人 +3 嘉奖</option>
                <option value="exemplary">典范 · 每人 +6 嘉奖</option>
                <option value="incomplete">不完整 / 不准确 · +0</option>
              </DraftSelect>
            </label>
            <label>
              最终评级
              <DraftSelect scope={settlement} name="finalGrade" initial="AAA">
                {["AAA", "AA", "A", "B", "C", "D", "F"].map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </DraftSelect>
            </label>
            <label>
              核定松散端
              <DraftNumber scope={settlement} name="looseEnds" max={9999} />
            </label>
            <div className="span-2 extra-awards">
              <h3>额外奖惩与免费成长</h3>
              <p className="muted">
                成长奖励按顺序标记所选轨道的空格，不消耗幕间时间，也不划去其他轨道。收益由 GM 核定。
              </p>
              {(mission.data?.participants ?? []).map((p) => (
                <div key={p.id}>
                  <span>
                    <b>{p.displayName}</b>
                    <ChaosComparison
                      reported={reports.data?.find((r) => r.playerId === p.id)?.reportedChaos}
                      actual={mission.data?.chaosAtEnd}
                    />
                  </span>
                  <label>
                    嘉奖
                    <DraftNumber scope={settlement} name={`c-${p.id}`} max={999} />
                  </label>
                  <label>
                    处分
                    <DraftNumber scope={settlement} name={`d-${p.id}`} max={999} />
                  </label>
                  {[
                    ["competency", "职能成长"],
                    ["reality", "现实成长"],
                    ["anomaly", "异常成长"],
                  ].map(([track, name]) => (
                    <label key={track}>
                      {name}
                      <DraftNumber scope={settlement} name={`g-${track}-${p.id}`} max={30} />
                    </label>
                  ))}
                </div>
              ))}
            </div>
            {error && (
              <div className="span-2">
                <Notice>{error}</Notice>
              </div>
            )}
            <div className="form-actions span-2">
              <button
                type="button"
                className="button secondary"
                disabled={busy}
                onClick={() => setShowFinalize(false)}
              >
                取消
              </button>
              <button className="button primary" disabled={busy}>
                {busy ? "正在提交…" : platformGm ? "确认结算并归档" : "提交给平台 GM 确认"}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </>
  );
}
