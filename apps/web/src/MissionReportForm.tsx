import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import { ArrowLeft, ArrowUpRight, Plus } from "lucide-react";
import { taPut } from "./api";
import type { Mission } from "./api";
import { useEmployee } from "./Company";
import { AgencyIcon } from "./agency/AgencyIcon";
import { Loading, Logo, Notice } from "./ui";
import { useResource } from "./useResource";
import "./mission-report.css";

const statuses = [
  { id: "neutralized", label: "中和", detail: "不影响绩效指标", icon: "ripple-gun" },
  { id: "captured", label: "捕获", detail: "每位特工 +3 嘉奖", icon: "briefcase" },
  { id: "escaped", label: "逃脱", detail: "每位特工 +3 处分", icon: "escape" },
  { id: "other", label: "其他", detail: "请补充结果", icon: "agent-question" },
] as const;
type Outcome = (typeof statuses)[number]["id"];
type LooseEnd = { name: string; count: string; notes: string };
type Objective = { objective: string; reward: string; agent: string };
type Report = {
  id: string;
  playerId?: string;
  outcome: Outcome;
  otherOutcome?: string;
  alias: string;
  behavior: string;
  focus: string;
  domain: string;
  reportedChaos?: number;
  looseEnds: number;
  looseEndEntries?: { name: string; count: number; notes: string }[];
  objectives: string[];
  objectiveEntries?: Objective[];
  narrative: string;
  reviewStatus: string;
  reviewNote: string;
};
const emptyLooseEnd = (): LooseEnd => ({ name: "", count: "", notes: "" });
const emptyObjective = (): Objective => ({ objective: "", reward: "", agent: "" });
function draftFrom(report?: Report) {
  const looseEnds =
    report?.looseEndEntries?.map((row) => ({ ...row, count: String(row.count) })) ??
    (report?.looseEnds ? [{ name: "", count: String(report.looseEnds), notes: "" }] : []);
  const objectives =
    report?.objectiveEntries ??
    report?.objectives?.map((objective) => ({ objective, reward: "", agent: "" })) ??
    [];
  return {
    outcome: report?.outcome ?? "captured",
    otherOutcome: report?.otherOutcome ?? "",
    alias: report?.alias ?? "",
    behavior: report?.behavior ?? "",
    focus: report?.focus ?? "",
    domain: report?.domain ?? "",
    narrative: report?.narrative ?? "",
    chaos: report?.reportedChaos === undefined ? "" : String(report.reportedChaos),
    looseEnds: [
      ...looseEnds,
      ...Array.from({ length: Math.max(0, 5 - looseEnds.length) }, emptyLooseEnd),
    ],
    objectives: [
      ...objectives,
      ...Array.from({ length: Math.max(0, 3 - objectives.length) }, emptyObjective),
    ],
  };
}

export function ReportEditor() {
  const { id } = useParams();
  const { user } = useEmployee();
  const base = user?.role === "gm" ? "/gm" : "/app";
  const mission = useResource<Mission>(`/ta/missions/${id}`);
  const reports = useResource<Report[]>(`/ta/missions/${id}/reports`);
  const report = reports.data?.find((r) => !r.playerId || r.playerId === user?.id);
  const [draft, setDraft] = useState(() => draftFrom());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => setDraft(draftFrom(report)), [id, report]);
  const locked = mission.data?.status !== "awaiting_reports" || report?.reviewStatus === "approved";
  const looseEnds = draft.looseEnds.reduce((sum, row) => sum + Number(row.count), 0);
  const edit = <K extends keyof typeof draft>(key: K, value: (typeof draft)[K]) =>
    setDraft((previous) => ({ ...previous, [key]: value }));
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (locked || busy) return;
    if (draft.chaos === "") {
      setError("请填写自行核算的混沌池。");
      return;
    }
    if (looseEnds > 9999) {
      setError("松散端合计不能超过 9999。");
      return;
    }
    setError("");
    setBusy(true);
    const looseEndEntries = draft.looseEnds
      .filter((row) => row.name || row.count || row.notes)
      .map((row) => ({ ...row, count: Number(row.count) }));
    const objectiveEntries = draft.objectives.filter(
      (row) => row.objective || row.reward || row.agent,
    );
    try {
      const saved = await taPut<Report>(`/missions/${id}/reports/me`, {
        outcome: draft.outcome,
        otherOutcome: draft.outcome === "other" ? draft.otherOutcome : undefined,
        alias: draft.alias,
        behavior: draft.behavior,
        focus: draft.focus,
        domain: draft.domain,
        reportedChaos: Number(draft.chaos),
        looseEnds,
        looseEndEntries,
        objectiveEntries,
        objectives: objectiveEntries.map((row) => row.objective),
        narrative: draft.narrative,
      });
      reports.setData([saved]);
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  }
  if (mission.loading || reports.loading) return <Loading />;
  if (mission.error || reports.error) return <Notice>{mission.error || reports.error}</Notice>;
  return (
    <>
      <Link className="back-link" to={`${base}/missions`}>
        <ArrowLeft size={15} />
        返回外勤任务
      </Link>
      <article className="a1-sheet">
        <header className="a1-header">
          <span className="a1-code">A1</span>
          <div>
            <h1>任务报告表</h1>
            <p>
              {mission.data?.code} · {mission.data?.name}
            </p>
          </div>
          <span className="a1-wordmark">
            <Logo />
          </span>
        </header>
        {report?.reviewStatus === "changes_requested" && (
          <Notice kind="info">总经理要求修改。{report.reviewNote}</Notice>
        )}
        {report?.reviewStatus === "submitted" && (
          <Notice kind="success">报告已提交，等待总经理审阅。</Notice>
        )}
        {report?.reviewStatus === "approved" && (
          <Notice kind="success">总经理已核准本报告。{report.reviewNote}</Notice>
        )}
        {error && <Notice>{error}</Notice>}
        <form onSubmit={submit}>
          <fieldset disabled={locked || busy}>
            <div className="a1-columns">
              <section className="a1-status">
                <h2>异常体状态</h2>
                <div className="a1-status-grid" role="radiogroup" aria-label="异常体状态">
                  {statuses.map(({ id: status, label, detail, icon }) => (
                    <label key={status}>
                      <AgencyIcon name={icon} size={34} />
                      <span>
                        <strong>{label}</strong>
                        <small>{detail}</small>
                      </span>
                      <input
                        type="radio"
                        name="outcome"
                        value={status}
                        checked={draft.outcome === status}
                        onChange={() => edit("outcome", status)}
                      />
                    </label>
                  ))}
                </div>
                {draft.outcome === "other" && (
                  <label className="a1-other">
                    其他结果
                    <input
                      value={draft.otherOutcome}
                      maxLength={500}
                      onChange={(e) => edit("otherOutcome", e.target.value)}
                    />
                  </label>
                )}
              </section>
              <div className="a1-metrics">
                <div className="a1-metric grade">
                  <strong>最终评级</strong>
                  <span>{mission.data?.finalGrade || "由 GM 填写"}</span>
                </div>
                <label className="a1-metric">
                  <strong>混沌池</strong>
                  <input
                    aria-label="自行填报混沌池"
                    type="number"
                    min={0}
                    max={Number.MAX_SAFE_INTEGER}
                    step={1}
                    required
                    value={draft.chaos}
                    placeholder={locked ? "未填报" : "请填写"}
                    onChange={(e) => edit("chaos", e.target.value)}
                  />
                </label>
                <p>请自行核算外勤结束时的混沌池。填报有误时，总经理可核定处分。</p>
              </div>
              <div className="a1-main">
                <section>
                  <h2>异常体分析</h2>
                  <div className="a1-analysis">
                    <label>
                      <span>代号</span>
                      <input
                        required
                        maxLength={500}
                        value={draft.alias}
                        onChange={(e) => edit("alias", e.target.value)}
                      />
                    </label>
                    {(
                      [
                        ["behavior", "行为方式"],
                        ["focus", "焦点"],
                        ["domain", "域界"],
                      ] as const
                    ).map(([key, label]) => (
                      <label key={key}>
                        <span>{label}</span>
                        <textarea
                          rows={key === "behavior" ? 3 : 2}
                          maxLength={10000}
                          value={draft[key]}
                          onChange={(e) => edit(key, e.target.value)}
                        />
                      </label>
                    ))}
                  </div>
                </section>
                <section>
                  <h2>松散端</h2>
                  <div className="a1-table a1-loose">
                    <table>
                      <thead>
                        <tr>
                          <th>称呼</th>
                          <th>数量</th>
                          <th>备注</th>
                        </tr>
                      </thead>
                      <tbody>
                        {draft.looseEnds.map((row, index) => (
                          <tr key={index}>
                            {(["name", "count", "notes"] as const).map((key, column) => {
                              const field = {
                                "aria-label": `松散端第 ${index + 1} 行${["称呼", "数量", "备注"][column]}`,
                                value: row[key],
                                onChange: (
                                  event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>,
                                ) =>
                                  edit(
                                    "looseEnds",
                                    draft.looseEnds.map((item, i) =>
                                      i === index ? { ...item, [key]: event.target.value } : item,
                                    ),
                                  ),
                              };
                              return (
                                <td key={key}>
                                  {key === "count" ? (
                                    <input {...field} type="number" min={0} max={9999} />
                                  ) : (
                                    <textarea {...field} rows={1} maxLength={500} />
                                  )}
                                </td>
                              );
                            })}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="a1-table-footer">
                    <span>合计 {looseEnds}</span>
                    {!locked && draft.looseEnds.length < 50 && (
                      <button
                        type="button"
                        className="inline-action"
                        onClick={() => edit("looseEnds", [...draft.looseEnds, emptyLooseEnd()])}
                      >
                        <Plus size={13} />
                        添加松散端
                      </button>
                    )}
                  </div>
                </section>
              </div>
              <aside className="a1-awards">
                <h2>奖惩名单</h2>
                {[
                  { label: "MVP", icon: "mvp" as const },
                  { label: "观察期", icon: "probation" as const },
                  { label: "重在参与", icon: "participant" as const },
                ].map(({ label, icon }) => (
                  <div key={label}>
                    <h3>
                      {label}
                      <AgencyIcon name={icon} size={24} />
                    </h3>
                    <p>由总经理核定</p>
                  </div>
                ))}
              </aside>
            </div>
            <section className="a1-objectives">
              <h2>可选目标</h2>
              <div className="a1-table">
                <table>
                  <thead>
                    <tr>
                      <th>目标</th>
                      <th>奖励</th>
                      <th>达成的特工</th>
                    </tr>
                  </thead>
                  <tbody>
                    {draft.objectives.map((row, index) => (
                      <tr key={index}>
                        {(["objective", "reward", "agent"] as const).map((key, column) => (
                          <td key={key}>
                            <textarea
                              rows={1}
                              aria-label={`可选目标第 ${index + 1} 行${["目标", "奖励", "特工"][column]}`}
                              maxLength={key === "objective" ? 1000 : 500}
                              value={row[key]}
                              onChange={(e) =>
                                edit(
                                  "objectives",
                                  draft.objectives.map((item, i) =>
                                    i === index ? { ...item, [key]: e.target.value } : item,
                                  ),
                                )
                              }
                            />
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {!locked && draft.objectives.length < 50 && (
                <button
                  type="button"
                  className="inline-action"
                  onClick={() => edit("objectives", [...draft.objectives, emptyObjective()])}
                >
                  <Plus size={13} />
                  添加可选目标
                </button>
              )}
            </section>
            <label className="a1-narrative">
              任务经过与备注
              <textarea
                required
                maxLength={10000}
                rows={7}
                value={draft.narrative}
                onChange={(e) => edit("narrative", e.target.value)}
              />
            </label>
          </fieldset>
          <footer className="a1-footer">
            <p>
              完整报告为每位队员带来 3 嘉奖。
              <br />
              典范报告为每位队员带来 6 嘉奖。
            </p>
            {!locked && (
              <button className="button primary" disabled={busy}>
                {busy ? "正在提交…" : report ? "重新提交报告" : "提交任务报告"}
                <ArrowUpRight size={17} />
              </button>
            )}
          </footer>
        </form>
      </article>
    </>
  );
}
