import { useEffect, useState } from "react";
import { Search } from "lucide-react";
import { Link } from "react-router-dom";
import { CocError, CocModal } from "./shared";
import { cardOrigin, type Card, type Scenario } from "./types";
import { useHistoryPage } from "./useHistory";

type History = ReturnType<typeof useHistoryPage>;

export function HistoryFilters({ history }: { history: History }) {
  const { scenes, canSeeAll, filters, change, error, loading } = history;
  const prompt = scenes ? "查找剧本名称、守密人或完整 ID" : "查找姓名、玩家或完整 ID";
  // BrowserRouter commits navigation in a transition; keep typing and IME synchronous.
  const [text, setText] = useState(filters.q);
  useEffect(() => setText(filters.q), [filters.q]);
  return (
    <>
      <div className="abyss-filterbar abyss-history-filters">
        <label className="abyss-search">
          <Search size={17} />
          <input
            type="search"
            aria-label={prompt}
            placeholder={prompt}
            value={text}
            maxLength={100}
            onChange={(e) => {
              setText(e.target.value);
              change({ q: e.target.value });
            }}
          />
        </label>
        {canSeeAll && (
          <select
            aria-label={scenes ? "调查身份" : "调查员归属"}
            value={filters.scope}
            onChange={(e) => change({ scope: e.target.value })}
          >
            <option value="all">{scenes ? "全部调查" : "全部调查员"}</option>
            <option value="mine">{scenes ? "我的调查" : "我的调查员"}</option>
            {scenes && <option value="keeper">我主持的</option>}
            {scenes && <option value="player">我在席的</option>}
          </select>
        )}
        {scenes && (
          <select
            aria-label="剧本状态"
            value={filters.status}
            onChange={(e) => change({ status: e.target.value })}
          >
            <option value="all">全部状态</option>
            <option value="recruiting">招募中</option>
            <option value="active">调查进行中</option>
            <option value="completed">已封存</option>
          </select>
        )}
      </div>
      {!history.paged && !loading && !error && (
        <p className="abyss-muted">当前版本仅在已载入的档案中查找。</p>
      )}
      {loading && <p role="status">正在查找档案…</p>}
      {error && (
        <div className="abyss-actions">
          <CocError error={error} />
          <button type="button" onClick={history.refresh}>
            重新加载
          </button>
        </div>
      )}
    </>
  );
}

export function HistoryPager({ history }: { history: History }) {
  const { previous, next, pageNumber, change } = history;
  if (!previous && !next) return null;
  return (
    <nav className="abyss-history-pages" aria-label={history.scenes ? "剧本翻页" : "调查员翻页"}>
      {pageNumber > 2 && (
        <button type="button" onClick={() => change({})}>
          首页
        </button>
      )}
      <button type="button" disabled={!previous} onClick={previous}>
        上一页
      </button>
      <span role="status">第 {pageNumber} 页</span>
      <button type="button" disabled={!next} onClick={next}>
        下一页
      </button>
    </nav>
  );
}

export function HistoryJoin({
  scenario,
  busy,
  error,
  close,
  submit,
}: {
  scenario: Scenario;
  busy: boolean;
  error: string;
  close: () => void;
  submit: (body: { characterId: string; password?: string }) => void;
}) {
  const history = useHistoryPage<Card>("characters", scenario);
  const [password, setPassword] = useState("");
  const [selection, select] = useState<Card>();
  // Returning to a page after a search must never silently re-select a name/version.
  const selected = history.items?.find((card) => card === selection);
  return (
    <CocModal title="选择本次调查的身份" close={close}>
      <p className="abyss-muted">
        只列出你本人的可用卡。
        {scenario.pointBuy ? `购点上限 ${scenario.pointCap}。` : "本桌仅接受随机属性卡。"}
        开场前可以退出并重新选择。
      </p>
      <HistoryFilters history={history} />
      <div className="abyss-card-options" key={history.pageNumber}>
        {history.items?.map((card) => (
          <label key={card.id}>
            <input
              type="radio"
              name="character"
              disabled={busy}
              checked={selected === card}
              onChange={() => select(card)}
            />
            <div>
              <b>{card.profile.name}</b>
              <small>
                {cardOrigin(card)} · {card.method === "random" ? "随机" : "购点"} · {card.total} 点
                · {card.id.slice(0, 6).toUpperCase()}
              </small>
            </div>
          </label>
        ))}
      </div>
      {history.items?.length === 0 && (
        <p>
          {history.filtered ? "没有符合条件的调查员。" : "暂无符合本桌要求的调查员。"}
          <Link to={"/coc/characters/new?scenario=" + scenario.id}>创建调查员 →</Link>
        </p>
      )}
      <HistoryPager history={history} />
      {scenario.private && (
        <label>
          房间密码
          <input
            type="password"
            autoComplete="off"
            maxLength={64}
            value={password}
            disabled={busy}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="私人剧本，请输入守密人给你的密码"
          />
        </label>
      )}
      <CocError error={error} />
      <button
        className="abyss-primary"
        disabled={!selected || busy || (scenario.private && !password)}
        onClick={() =>
          selected &&
          submit({ characterId: selected.id, ...(scenario.private ? { password } : {}) })
        }
      >
        {busy ? "正在报名…" : "以此身份加入调查"}
      </button>
    </CocModal>
  );
}
