import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import {
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  BriefcaseBusiness,
  CalendarDays,
  CheckCheck,
  ClipboardCheck,
  Clock3,
  FileText,
  Mail,
  Megaphone,
  Plus,
  RefreshCw,
  ShieldCheck,
  Users,
} from "lucide-react";
import { AgencyIcon } from "./agency/AgencyIcon";
import type { AgencyIconName } from "./agency/AgencyIcon";
import { useEmployee } from "./Company";
import { canLaunchModule, isPlatformGm } from "./platform/permissions";
import { Loading, Notice, PageHeading } from "./ui";
import { dateTime, missionStates, missionTypes } from "./api";
import { useResource } from "./useResource";
import { useMissionUpdates } from "./missionEvents";

type MissionPreview = {
  id: string;
  code: string;
  name: string;
  type: string;
  scheduledAt: string;
  status: string;
  capacity: number;
  participantCount: number;
  roomId: string | null;
  joined: boolean;
};
type CharacterSummary = {
  id: string;
  name: string;
  codename: string;
  agencyTitle: string;
  agencyStanding: string;
  anomaly: string;
  reality: string;
  competency: string;
  anomalyName?: string;
  realityName?: string;
  competencyName?: string;
  commendations: number;
  demerits: number;
  timeRemaining: number;
  qaCurrent: number;
  qaMax: number;
  needsSetup: boolean;
};
type DashboardData = {
  role: "player" | "gm";
  generatedAt: string;
  stats: {
    activeMissions: number;
    upcomingMissions: number;
    availableMissions: number;
    pendingReports: number;
    reportsInReview: number;
    unreadMail: number;
    pendingAnnouncements: number;
    employeeCount: number;
    totalMissions: number;
    pendingReviews: number;
    readySettlements: number;
    awaitingReportsMissions: number;
  };
  missions: { active: MissionPreview[]; upcoming: MissionPreview[]; available: MissionPreview[] };
  tasks: {
    reports: {
      mission: MissionPreview;
      status: "missing" | "changes_requested";
      reviewNote: string;
    }[];
    reviews: {
      mission: MissionPreview;
      playerId: string;
      playerName: string;
      submittedAt: string;
    }[];
    settlements: MissionPreview[];
  };
  character: CharacterSummary | null;
  mail: {
    unreadCount: number;
    items: {
      id: string;
      subject: string;
      sender: { id: string; displayName: string; role: string };
      createdAt: string;
    }[];
  };
  announcements: {
    pendingCount: number;
    items: {
      id: string;
      title: string;
      level: "important" | "normal";
      createdAt: string;
      acknowledged: boolean;
    }[];
  };
};

/** Same pictures as the side menu: mail has no counterpart in the licensed set. */
type DeskIconName = AgencyIconName | "mail";
function DeskIcon({ name, size = 22 }: { name: DeskIconName; size?: number }) {
  return name === "mail" ? (
    <Mail className="desk-mail" size={size} aria-hidden="true" />
  ) : (
    <AgencyIcon name={name} size={size} />
  );
}
function Panel({
  icon,
  title,
  total,
  link,
  children,
}: {
  icon: DeskIconName;
  title: string;
  total?: number;
  link?: { to: string; label: string };
  children: ReactNode;
}) {
  return (
    <section className="desk-panel">
      <header className="desk-panel-header">
        <div>
          <DeskIcon name={icon} />
          <h2>{title}</h2>
          {total !== undefined && <small>{total} 项</small>}
        </div>
        {link && (
          <Link to={link.to}>
            {link.label}
            <ArrowUpRight size={14} />
          </Link>
        )}
      </header>
      {children}
    </section>
  );
}
function Quiet({ children }: { children: ReactNode }) {
  return (
    <p className="desk-quiet">
      <span aria-hidden="true">▲</span>
      {children}
    </p>
  );
}
function DeskLink({
  to,
  className,
  children,
}: {
  to: string;
  className?: string;
  children: ReactNode;
}) {
  return to.startsWith("#") ? (
    <a className={className} href={to}>
      {children}
    </a>
  ) : (
    <Link className={className} to={to}>
      {children}
    </Link>
  );
}
function MissionRows({
  items,
  gm,
  kind,
}: {
  items: MissionPreview[];
  gm: boolean;
  kind: "active" | "upcoming" | "available";
}) {
  const base = gm ? "/gm" : "/app";
  return (
    <div className="desk-missions">
      {items.map((m) => (
        <Link
          className={`desk-mission ${kind}`}
          key={m.id}
          to={
            kind === "active" && m.roomId
              ? `/field/${m.roomId}`
              : `${base}/missions#mission-${m.id}`
          }
        >
          <div className="desk-mission-top">
            <span className="desk-code">{m.code}</span>
            <span className={`desk-state ${m.status}`}>{missionStates[m.status] ?? m.status}</span>
          </div>
          <h3>{m.name}</h3>
          <div className="desk-mission-meta">
            <span>{missionTypes[m.type] ?? m.type}</span>
            <span>
              <Users size={12} />
              {m.participantCount} / {m.capacity}
            </span>
          </div>
          <footer>
            <time>
              <CalendarDays size={13} />
              {dateTime(m.scheduledAt)}
            </time>
            <span>
              {kind === "active" ? "进入外勤" : m.joined ? "查看安排" : "查看任务"}
              <ArrowRight size={14} />
            </span>
          </footer>
        </Link>
      ))}
    </div>
  );
}

export function Dashboard() {
  const { user, meLoaded } = useEmployee();
  const gm = isPlatformGm(user);
  const canLaunchTa = canLaunchModule(user, meLoaded, "ta");
  const base = gm ? "/gm" : "/app";
  const resource = useResource<DashboardData>("/ta/dashboard");
  const [refreshing, setRefreshing] = useState(false);
  const live = useRef(true);
  useMissionUpdates(resource.reload);
  useEffect(() => {
    live.current = true;
    const focus = () => {
      if (document.visibilityState === "visible") void resource.reload();
    };
    const timer = window.setInterval(focus, 30000);
    window.addEventListener("focus", focus);
    return () => {
      live.current = false;
      clearInterval(timer);
      window.removeEventListener("focus", focus);
    };
  }, [resource.reload]);
  async function refresh() {
    setRefreshing(true);
    try {
      await resource.reload();
    } finally {
      if (live.current) setRefreshing(false);
    }
  }
  const data = resource.data;
  if (!data && resource.loading) return <Loading label="正在整理您的工作台…" />;
  if (!data)
    return (
      <>
        <PageHeading overline="AgencyOS" title="工作台" />
        <Notice>{resource.error || "工作台暂未就绪。"}</Notice>
        <button className="button secondary" onClick={() => void refresh()} disabled={refreshing}>
          <RefreshCw size={16} />
          重新读取
        </button>
      </>
    );
  const stats = data.stats;
  const character = data.character;
  const metrics: {
    label: string;
    value: number;
    to: string;
    icon: DeskIconName;
    sub: string;
  }[] = gm
    ? [
        {
          label: "在册员工",
          value: stats.employeeCount,
          to: "/gm/characters",
          icon: "participant",
          sub: "特工档案室",
        },
        {
          label: "进行中外勤",
          value: stats.activeMissions,
          to: "#desk-active",
          icon: "ripple-gun",
          sub: "当前行动",
        },
        {
          label: "待审报告",
          value: stats.pendingReviews,
          to: "#desk-tasks",
          icon: "agent-question",
          sub: "等待管理层审核",
        },
        {
          label: "可结算任务",
          value: stats.readySettlements,
          to: "#desk-tasks",
          icon: "commendation",
          sub: "全员报告已通过",
        },
      ]
    : [
        {
          label: "我的外勤",
          value: stats.activeMissions,
          to: "#desk-active",
          icon: "ripple-gun",
          sub: "行动正在进行",
        },
        {
          label: "可领取任务",
          value: stats.availableMissions,
          to: "#desk-available",
          icon: "minor-anomaly",
          sub: "尚有空位的任务",
        },
        {
          label: "待办报告",
          value: stats.pendingReports,
          to: "#desk-tasks",
          icon: "outcome",
          sub: "待提交或需要修改",
        },
        {
          label: "未读邮件",
          value: stats.unreadMail,
          to: "/app/mail",
          icon: "mail",
          sub: "机构内部来信",
        },
      ];
  return (
    <div className="workbench">
      <PageHeading overline={gm ? "总经理管理系统" : "员工服务系统"} title="工作台">
        <button
          className="button secondary small"
          disabled={refreshing}
          onClick={() => void refresh()}
        >
          <RefreshCw size={14} />
          {refreshing ? "正在更新…" : "刷新总览"}
        </button>
      </PageHeading>
      {resource.error && <Notice>本次更新未完成：{resource.error} 当前保留上次读取的数据。</Notice>}
      <section className={`desk-welcome ${gm ? "management" : ""}`}>
        <div>
          <span className="desk-kicker">{gm ? "管理层专用" : "员工服务"}</span>
          <h2>
            {gm
              ? `${user?.displayName}，全局由您掌握。`
              : `欢迎归岗，${character?.name || user?.displayName}。`}
          </h2>
          <p>
            {gm
              ? "外勤、报告与员工动态，在这里汇合。"
              : "保持联系，完成任务，然后为生活留一点时间。"}
          </p>
          <Link
            className="button primary"
            to={canLaunchTa ? `${base}/missions?create=1` : `${base}/missions`}
          >
            {canLaunchTa ? <Plus size={16} /> : <BriefcaseBusiness size={16} />}{" "}
            {canLaunchTa ? "发布外勤任务" : "前往外勤任务"}
            <ArrowUpRight size={16} />
          </Link>
        </div>
        <div className="desk-read-time">
          <span className="status-light" />
          更新于 {dateTime(data.generatedAt)}
        </div>
      </section>
      <div className="desk-metrics" aria-label={gm ? "管理层状态摘要" : "员工状态摘要"}>
        {metrics.map(({ label, value, to, icon, sub }) => (
          <DeskLink key={label} to={to} className={value ? undefined : "zero"}>
            <DeskIcon name={icon} size={54} />
            <b>{value}</b>
            <span>{label}</span>
            <small>{sub}</small>
          </DeskLink>
        ))}
      </div>
      <div className="desk-columns">
        <div className="desk-main">
          <div id="desk-tasks" className="desk-anchor">
            <Panel
              icon="loose-ends"
              title={gm ? "待处理事项" : "我的待办"}
              total={
                gm
                  ? stats.pendingReviews + stats.readySettlements
                  : stats.pendingReports + (character?.needsSetup ? 1 : 0)
              }
            >
              {gm ? (
                <>
                  {data.tasks.reviews.map((r) => (
                    <Link
                      className="desk-task"
                      key={`${r.mission.id}-${r.playerId}`}
                      to={`/gm/missions/${r.mission.id}/reports?player=${r.playerId}`}
                    >
                      <span className="desk-task-icon">
                        <ClipboardCheck size={17} />
                      </span>
                      <div>
                        <span className="desk-code">待审核 · {r.mission.code}</span>
                        <h3>{r.playerName}的任务报告</h3>
                        <p>
                          {r.mission.name} · {dateTime(r.submittedAt)}
                        </p>
                      </div>
                      <ArrowUpRight size={16} />
                    </Link>
                  ))}
                  {data.tasks.settlements.map((m) => (
                    <Link
                      className="desk-task ready"
                      key={m.id}
                      to={`/gm/missions/${m.id}/reports`}
                    >
                      <span className="desk-task-icon">
                        <CheckCheck size={17} />
                      </span>
                      <div>
                        <span className="desk-code">可统一结算 · {m.code}</span>
                        <h3>{m.name}</h3>
                        <p>{m.participantCount} 位特工的报告已全部审核通过。</p>
                      </div>
                      <ArrowUpRight size={16} />
                    </Link>
                  ))}
                  {!stats.pendingReviews && !stats.readySettlements && (
                    <Quiet>暂时没有待审报告或可结算任务。</Quiet>
                  )}
                  {stats.awaitingReportsMissions > 0 && (
                    <div className="desk-task-note">
                      {stats.awaitingReportsMissions} 项任务正在报告阶段。
                      <Link to="/gm/missions">查看任务进度 →</Link>
                    </div>
                  )}
                  {(stats.pendingReviews > 5 || stats.readySettlements > 5) && (
                    <p className="desk-limit">
                      每类优先显示等待最久的 5 项，可前往任务调度查看全部。
                    </p>
                  )}
                </>
              ) : (
                <>
                  {character?.needsSetup && (
                    <Link className="desk-task" to="/app/character">
                      <span className="desk-task-icon">
                        <BookOpen size={17} />
                      </span>
                      <div>
                        <span className="desk-code">入职准备</span>
                        <h3>完善您的特工档案</h3>
                        <p>选择异常共鸣、现实身份与公司职能，完成 QA 配置。</p>
                      </div>
                      <ArrowUpRight size={16} />
                    </Link>
                  )}
                  {data.tasks.reports.map((r) => (
                    <Link
                      className="desk-task"
                      key={r.mission.id}
                      to={`/app/missions/${r.mission.id}/report`}
                    >
                      <span className="desk-task-icon">
                        <FileText size={17} />
                      </span>
                      <div>
                        <span className="desk-code">
                          {r.status === "changes_requested" ? "需要修改" : "待提交"} ·{" "}
                          {r.mission.code}
                        </span>
                        <h3>{r.mission.name}</h3>
                        <p>
                          {r.status === "changes_requested"
                            ? r.reviewNote || "总经理已退回报告，请修改后重新提交。"
                            : "外勤已经结束，请提交您的个人任务报告。"}
                        </p>
                      </div>
                      <ArrowUpRight size={16} />
                    </Link>
                  ))}
                  {!stats.pendingReports && !character?.needsSetup && (
                    <Quiet>当前待办已处理。请留意新的外勤安排。</Quiet>
                  )}
                  {stats.reportsInReview > 0 && (
                    <div className="desk-task-note">
                      <ShieldCheck size={14} />
                      {stats.reportsInReview} 份报告已提交，等待审核或统一结算。
                      <Link to="/app/missions">查看 →</Link>
                    </div>
                  )}
                  {stats.pendingReports > 5 && (
                    <p className="desk-limit">优先显示等待最久的 5 项，全部待办可在任务栏查看。</p>
                  )}
                </>
              )}
            </Panel>
          </div>
          <div id="desk-active" className="desk-anchor">
            <Panel
              icon="ripple-gun"
              title={gm ? "进行中的行动" : "我的进行中外勤"}
              total={stats.activeMissions}
              link={{ to: `${base}/missions`, label: "任务栏" }}
            >
              {data.missions.active.length ? (
                <MissionRows items={data.missions.active} gm={gm} kind="active" />
              ) : (
                <Quiet>
                  {gm
                    ? "暂无正在进行的外勤。发布任务并确认人员后即可开始。"
                    : "暂无进行中的外勤。领取任务后，等待总经理开始行动。"}
                </Quiet>
              )}
            </Panel>
          </div>
          <Panel
            icon="briefcase"
            title={gm ? "待开始的任务" : "已领取 · 等待出发"}
            total={stats.upcomingMissions}
            link={{ to: `${base}/missions`, label: "全部安排" }}
          >
            {data.missions.upcoming.length ? (
              <MissionRows items={data.missions.upcoming} gm={gm} kind="upcoming" />
            ) : (
              <Quiet>
                {gm
                  ? "暂无待开始任务。下一次行动，等待您的安排。"
                  : "尚未领取待开始的任务，可在任务栏选择参加。"}
              </Quiet>
            )}
          </Panel>
          {!gm && (
            <div id="desk-available" className="desk-anchor">
              <Panel
                icon="minor-anomaly"
                title="等待您的加入"
                total={stats.availableMissions}
                link={{ to: "/app/missions", label: "全部任务" }}
              >
                {data.missions.available.length ? (
                  <MissionRows items={data.missions.available} gm={false} kind="available" />
                ) : (
                  <Quiet>暂时没有可领取的任务，稍后再来看看。</Quiet>
                )}
              </Panel>
            </div>
          )}
        </div>
        <aside className="desk-aside">
          {gm ? (
            <section className="desk-identity management">
              <header>
                <h2>分部运营概览</h2>
                <p>每一项任务的闭环，都在维护现实的稳定。</p>
              </header>
              <dl>
                <div>
                  <AgencyIcon name="briefcase" size={30} />
                  <dt>任务总数</dt>
                  <dd>{stats.totalMissions}</dd>
                </div>
                <div>
                  <AgencyIcon name="wait" size={30} />
                  <dt>等待开始</dt>
                  <dd>{stats.upcomingMissions}</dd>
                </div>
                <div>
                  <AgencyIcon name="outcome" size={30} />
                  <dt>报告阶段</dt>
                  <dd>{stats.awaitingReportsMissions}</dd>
                </div>
                <div>
                  <DeskIcon name="mail" size={30} />
                  <dt>未读邮件</dt>
                  <dd>{stats.unreadMail}</dd>
                </div>
              </dl>
              <Link to="/gm/characters">
                查阅全员档案
                <ArrowUpRight size={15} />
              </Link>
            </section>
          ) : (
            character && (
              <section className="desk-identity">
                <header>
                  <h2>{character.name}</h2>
                  <p>
                    {character.codename || "代号尚未登记"} · {character.agencyTitle}
                  </p>
                </header>
                <div className="desk-arc">
                  <span>
                    A <b>{character.anomalyName || character.anomaly || "异常待选"}</b>
                  </span>
                  <span>
                    R <b>{character.realityName || character.reality || "现实待选"}</b>
                  </span>
                  <span>
                    C <b>{character.competencyName || character.competency || "职能待选"}</b>
                  </span>
                </div>
                <dl>
                  <div>
                    <AgencyIcon name="commendation" size={30} />
                    <dt>嘉奖余额</dt>
                    <dd>{character.commendations}</dd>
                  </div>
                  <div>
                    <AgencyIcon name="demerit" size={30} />
                    <dt>累计处分</dt>
                    <dd>{character.demerits}</dd>
                  </div>
                  <div>
                    <AgencyIcon name="qa" size={30} />
                    <dt>可用 QA</dt>
                    <dd>
                      {character.qaCurrent}
                      <small> / {character.qaMax}</small>
                    </dd>
                  </div>
                  <div>
                    <AgencyIcon name="wait" size={30} />
                    <dt>幕间时间</dt>
                    <dd>{character.timeRemaining}</dd>
                  </div>
                </dl>
                <p className="desk-standing">
                  <ShieldCheck size={13} />
                  {character.agencyStanding || "信誉待登记"}
                </p>
                <Link to="/app/character">
                  查看角色卡与成长轨道
                  <ArrowUpRight size={15} />
                </Link>
              </section>
            )
          )}
          <Panel
            icon="mail"
            title="未读来信"
            total={data.mail.unreadCount}
            link={{ to: `${base}/mail`, label: "邮箱" }}
          >
            {data.mail.items.length ? (
              <div className="desk-notices">
                {data.mail.items.map((m) => (
                  <Link key={m.id} to={`${base}/mail?mail=${m.id}`}>
                    <span className="desk-notice-meta">
                      <b>{m.sender.displayName}</b>
                      <time>{dateTime(m.createdAt)}</time>
                    </span>
                    <h3>
                      <i />
                      {m.subject}
                    </h3>
                    <ArrowUpRight size={14} />
                  </Link>
                ))}
              </div>
            ) : (
              <Quiet>未读来信已清空。</Quiet>
            )}
          </Panel>
          <Panel
            icon="agent-alert"
            title="机构公告"
            link={{ to: `${base}/announcements`, label: "全部" }}
          >
            {!gm && data.announcements.pendingCount > 0 && (
              <p className="desk-announcement-reminder">
                <Megaphone size={14} />
                {data.announcements.pendingCount} 项重要公告待确认
              </p>
            )}
            {data.announcements.items.length ? (
              <div className="desk-notices">
                {data.announcements.items.map((a) => (
                  <Link key={a.id} to={`${base}/announcements#announcement-${a.id}`}>
                    <span className="desk-notice-meta">
                      <b className={a.level === "important" ? "important" : ""}>
                        {a.level === "important" ? "重要公告" : "一般公告"}
                      </b>
                      <time>{dateTime(a.createdAt)}</time>
                    </span>
                    <h3>{a.title}</h3>
                    <ArrowUpRight size={14} />
                  </Link>
                ))}
              </div>
            ) : (
              <Quiet>暂无机构公告。</Quiet>
            )}
          </Panel>
          <div className="desk-shortcuts">
            <h2>常用入口</h2>
            {(gm
              ? ([
                  { to: "/gm/missions?create=1", label: "发布外勤任务", icon: "briefcase" },
                  { to: "/gm/characters", label: "特工档案室", icon: "dossier" },
                  { to: "/gm/mail", label: "内部邮件", icon: "mail" },
                  { to: "/gm/announcements", label: "平台公告", icon: "agent-alert" },
                  { to: "/gm/archives", label: "全部档案", icon: "manual" },
                ] as const)
              : ([
                  { to: "/app/missions", label: "领取外勤任务", icon: "briefcase" },
                  { to: "/app/character", label: "角色卡与成长", icon: "dossier" },
                  { to: "/app/mail", label: "内部邮件", icon: "mail" },
                  { to: "/app/announcements", label: "机构公告", icon: "agent-alert" },
                  { to: "/app/archives", label: "公开档案", icon: "manual" },
                ] as const)
            ).map(({ to, label, icon }) => (
              <Link key={to} to={to}>
                <DeskIcon name={icon} size={18} />
                {label}
                <ArrowUpRight size={13} />
              </Link>
            ))}
          </div>
          <p className="desk-motto">
            <span />
            一切正常，始于您的工作。
          </p>
        </aside>
      </div>
      <footer className="desk-footer">
        <Clock3 size={13} /> 总览随任务动态更新，并定期同步邮件与公告。
      </footer>
    </div>
  );
}
