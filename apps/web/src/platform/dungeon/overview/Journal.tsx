import { Link } from "react-router-dom";
import { dateTime } from "../../../api";
import { genericTableStatusLabels } from "../../helpers";
import type { AdventureLog } from "./api";

const milestones = [
  ["adventures", "经历过的探险", "场", "以玩家身份开团"],
  ["lives", "扮演过几种人生", "种", "出场过的不同角色卡"],
  ["battles", "经历了多少战斗", "次", "参战或主持的开战次数"],
  ["dungeons", "建立了几个地牢", "个", "自己开的桌，含招募中"],
] as const;

const tableUrl = (id: string) => `/workspace/tables/${encodeURIComponent(id)}`;

export function Journal({
  log,
  moduleId,
  name,
  canLaunch,
  sheets,
  refresh,
}: {
  log: AdventureLog;
  moduleId: string;
  name: string;
  canLaunch: boolean;
  sheets: boolean;
  refresh: () => void;
}) {
  const base = `/workspace/modules/${encodeURIComponent(moduleId)}`;
  const next = log.recent.find((table) => table.status === "active");
  return (
    <div className="dg-journal">
      <header className="dg-camp">
        <div className="dg-camp-copy">
          <div className="dg-traveller">
            <bdi>{name}</bdi> 的冒险手记
          </div>
          <h1>冒险总览</h1>
          <p>
            {log.adventures
              ? `作为玩家，${log.active} 场探险进行中，${log.completed} 场已落幕。`
              : "营火正旺，下一段故事从这里开始。"}
          </p>
          <div className="p-actions">
            {next ? (
              <Link
                className="p-btn primary"
                to={tableUrl(next.id)}
                aria-label={`继续冒险：${next.title}`}
                title={next.title}
              >
                继续冒险
              </Link>
            ) : (
              <Link className="p-btn primary" to={`${base}/tables`}>
                寻找冒险
              </Link>
            )}
            {sheets && (
              <Link className="p-btn" to={`${base}/sheets`}>
                我的角色
              </Link>
            )}
            {canLaunch && (
              <Link className="p-btn" to={`${base}/tables?create=1`}>
                新开一桌
              </Link>
            )}
          </div>
        </div>
      </header>

      <dl className="dg-milestones" aria-label="本模块的个人记录">
        {milestones.map(([key, label, unit, hint]) => (
          <div key={key} className={`p-card dg-${key}`}>
            <dt>{label}</dt>
            <dd>
              <strong>{log[key].toLocaleString("zh-CN")}</strong> {unit}
            </dd>
            <dd>{hint}</dd>
          </div>
        ))}
      </dl>
      {log.limited && (
        <p className="dg-limited">
          记录不完整：最多统计最近 1,000 桌，旧桌的战斗只计能确认的场次。
        </p>
      )}

      <section className="p-card dg-recent" aria-labelledby="dg-recent-title">
        <div className="p-card-head">
          <h2 id="dg-recent-title">最近的旅程</h2>
          <div className="p-actions">
            <button type="button" className="p-btn small ghost" onClick={refresh}>
              刷新总览
            </button>
            <Link className="p-btn small" to={`${base}/tables`}>
              桌列表 →
            </Link>
          </div>
        </div>
        {log.recent.length ? (
          <ul>
            {log.recent.map((table) => (
              <li key={table.id}>
                <Link to={tableUrl(table.id)}>
                  <span
                    className={`p-badge ${table.status === "active" ? "ok" : table.status === "recruiting" ? "warn" : ""}`}
                  >
                    {genericTableStatusLabels[table.status]}
                  </span>
                  <div>
                    <strong>
                      <bdi>{table.title}</bdi>
                    </strong>
                    <div>
                      {table.host ? "主持" : "玩家"} ·{" "}
                      {table.edition ? `${table.edition} 版` : "未标注版本"}
                    </div>
                  </div>
                  <time dateTime={table.updatedAt}>更新于 {dateTime(table.updatedAt)}</time>
                  <span aria-hidden="true">→</span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <div className="dg-blank">
            <strong>还没有在桌记录</strong>
            <p>加入一张招募中的桌，等队伍开团后，探险和角色就会记在这里。</p>
          </div>
        )}
        <footer>探险和角色只统计你仍有玩家席位的桌。自己开的桌，转交主持后仍计入地牢。</footer>
      </section>
    </div>
  );
}
