import { useEffect, useReducer, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowUpRight } from "lucide-react";
import { api, ApiError } from "../api";
import { useAuth } from "../Auth";
import { AbyssMark } from "./art";
import { CocError, useCoc } from "./shared";
import { useScenarioListRefresh } from "./tableEvents";
import { statusLabel, type Card, type Scenario } from "./types";

type Recent = Pick<Scenario, "id" | "title" | "era" | "keeperName" | "status"> & {
  role: "keeper" | "player";
};
type Statistics = {
  characters: number;
  hosted: number;
  played: number;
  enrolled: number;
  active: number;
  completed: number;
  recent: Recent[];
};

const metrics = [
  ["characters", "我的调查员", "/coc/characters?scope=mine"],
  ["hosted", "我主持过", "/coc/scenarios?scope=keeper"],
  ["played", "我参加过", "/coc/scenarios?scope=player"],
  ["enrolled", "已报名待开场", "/coc/scenarios?scope=player&status=recruiting"],
  ["active", "进行中", "/coc/scenarios?scope=mine&status=active"],
  ["completed", "已结团", "/coc/scenarios?scope=mine&status=completed"],
] as const;

export function DashboardStatistics() {
  const [stats, setStats] = useState<Statistics | null>(null);
  const [error, setError] = useState("");
  const [revision, refresh] = useReducer((n: number) => n + 1, 0);
  useScenarioListRefresh(refresh, 30000);
  useEffect(() => {
    // A slow reply from before a seat change must not overwrite its replacement.
    const controller = new AbortController();
    const { signal } = controller;
    api<Statistics>("/coc7/statistics", { signal })
      .then((data) => {
        if (signal.aborted) return;
        setStats(data);
        setError("");
      })
      .catch((e) => {
        if (signal.aborted) return;
        if (e instanceof ApiError && [401, 403, 404].includes(e.status)) setStats(null);
        setError(e.message);
      });
    return () => controller.abort();
  }, [revision]);

  return (
    <>
      <CocError error={error && (stats ? `刷新失败，仍显示上次统计。${error}` : error)} />
      {error && <button onClick={refresh}>重试个人统计</button>}
      <div className="abyss-metrics" role="group" aria-label="个人统计">
        {metrics.map(([key, label, to]) => (
          <Link key={key} to={to}>
            <strong>{stats?.[key] ?? "—"}</strong>
            <p>{label}</p>
          </Link>
        ))}
      </div>
      <p className="abyss-muted">
        主持和参加只算已开场的调查，按守密人和在席玩家分别统计。进行中和已结团包含两种身份。
        旁观、已退出或被清退的报名不计入。
      </p>
      {stats ? (
        <RecentInvestigations recent={stats.recent} />
      ) : !error ? (
        <p role="status">正在查阅调查记录…</p>
      ) : null}
    </>
  );
}

/** Legacy lists and offline snapshots only describe a window of the visible records. */
export function RecentSummary() {
  const { user } = useAuth();
  const { data: cards, error } = useCoc<Card[]>("/characters");
  const { data: scenarios, error: scenarioError } = useCoc<Scenario[]>("/scenarios");
  const relevant = scenarios?.filter(
    (s) => s.keeperId === user?.id || s.participants.some((p) => p.userId === user?.id),
  );
  return (
    <>
      <CocError error={error || scenarioError} />
      <div className="abyss-metrics">
        <Link to="/coc/characters">
          <strong>{cards?.length ?? "—"}</strong>
          <p>{user?.role === "gm" ? "可见调查员" : "我的调查员档案"}</p>
        </Link>
        <Link to="/coc/scenarios">
          <strong>{scenarios?.filter((s) => s.status === "recruiting").length ?? "—"}</strong>
          <p>可见招募</p>
        </Link>
        <Link to="/coc/scenarios">
          <strong>{relevant?.filter((s) => s.status === "active").length ?? "—"}</strong>
          <p>我的进行中调查</p>
        </Link>
      </div>
      <p className="abyss-muted">
        仅统计近期列表中的记录（最多 500 张卡、300 桌），不是个人总数。离线摘要不含报名名单。
      </p>
      {relevant && (
        <RecentInvestigations
          limited
          recent={relevant.slice(0, 6).map((s) => ({
            ...s,
            role: s.keeperId === user?.id ? "keeper" : "player",
          }))}
        />
      )}
    </>
  );
}

function RecentInvestigations({ recent, limited }: { recent: Recent[]; limited?: boolean }) {
  return (
    <>
      <div className="abyss-section-title">
        <div>
          <small>CASE FILES · 按创建时间显示最近六桌</small>
          <h2>我的调查</h2>
        </div>
        <Link to={limited ? "/coc/scenarios" : "/coc/scenarios?scope=mine"}>
          {limited ? "全部招募启事" : "查看全部"} <ArrowUpRight size={16} />
        </Link>
      </div>
      {recent.length ? (
        <div className="abyss-case-list">
          {recent.map((s) => (
            <Link key={s.id} to={"/coc/scenarios/" + s.id}>
              <span className={"abyss-tag " + s.status}>{statusLabel[s.status]}</span>
              <div>
                <h3>{s.title}</h3>
                <p>
                  {s.era} · {s.role === "keeper" ? "我主持" : `守密人 ${s.keeperName}`}
                  {s.role === "player" && s.status === "recruiting" && " · 已报名"}
                </p>
              </div>
              <ArrowUpRight />
            </Link>
          ))}
        </div>
      ) : (
        <div className="abyss-empty">
          <AbyssMark size={56} />
          <h3>{limited ? "近期列表中没有我的调查" : "调查尚未开始"}</h3>
          <p>建立一位调查员，然后选择一则招募启事。</p>
          <Link to="/coc/scenarios">
            寻找调查 <ArrowUpRight size={15} />
          </Link>
        </div>
      )}
    </>
  );
}
