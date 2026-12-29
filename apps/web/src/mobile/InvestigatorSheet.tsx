import { useState } from "react";
import {
  Activity,
  Backpack,
  BookOpen,
  Dices,
  HeartPulse,
  Search,
  ShieldAlert,
  Sparkles,
  UserRound,
} from "lucide-react";
import { CardPortrait } from "../coc7/portrait";
import { conditionNames } from "../coc7/Recovery";
import { occupationLabel, skillName, statNote } from "../coc7/shared";
import { cardOrigin, type Card, type Catalog } from "../coc7/types";
import "./investigator.css";

type RollKind = "skill" | "attribute" | "luck" | "sanity";
type SheetTab = "overview" | "skills" | "background";

const fallbackStatNames: Record<string, string> = {
  STR: "力量",
  CON: "体质",
  SIZ: "体型",
  DEX: "敏捷",
  APP: "外貌",
  INT: "智力",
  POW: "意志",
  EDU: "教育",
};

const fallbackBgLabels: Record<string, string> = {
  description: "个人描述",
  belief: "思想／信念",
  person: "重要之人",
  place: "意义非凡之地",
  treasure: "宝贵之物",
  traits: "特点",
  scars: "伤口／疤痕",
  phobias: "恐惧症／狂躁症",
};

function formatMoney(currency: string, value: number | string | null | undefined): string {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "number") {
    return `${currency}${value.toLocaleString("zh-CN", { maximumFractionDigits: 2 })}`;
  }
  return value;
}

export function InvestigatorRoster({
  cards,
  select,
}: {
  cards: Card[];
  select: (id: string) => void;
}) {
  return (
    <div className="m3-roster" role="list" aria-label="调查员队伍列表">
      {cards.length === 0 ? (
        <p className="m3-roster-empty">暂无调查员</p>
      ) : (
        cards.map((card) => {
          const cond = card.combatStatus?.condition ?? "normal";
          const major = Boolean(card.combatStatus?.major);
          const occ = occupationLabel(card);
          return (
            <button
              key={card.id}
              type="button"
              className="m3-roster-item"
              data-card-id={card.id}
              onClick={() => select(card.id)}
            >
              <div className="m3-roster-head">
                <strong className="m3-roster-name">{card.profile.name || "未命名调查员"}</strong>
                <span className="m3-roster-player">玩家：{card.ownerName || "—"}</span>
              </div>
              <div className="m3-roster-meta">
                {occ && <span>{occ}</span>}
                <span className={`m3-badge ${cond === "normal" ? "ok" : "danger"}`}>
                  {conditionNames[cond]}
                </span>
                {major && <span className="m3-badge danger">重伤</span>}
              </div>
              <div className="m3-roster-stats">
                <span className="m3-roster-stat">
                  HP{" "}
                  <b>
                    {card.resources.hp}/{card.derived.hpMax}
                  </b>
                </span>
                <span className="m3-roster-stat">
                  SAN <b>{card.resources.san}</b>
                </span>
                <span className="m3-roster-stat">
                  MP <b>{card.resources.mp}</b>
                </span>
              </div>
            </button>
          );
        })
      )}
    </div>
  );
}

export function InvestigatorSheet({
  card,
  catalog,
  keeper,
  roll,
  resources,
  growth,
  backpack,
}: {
  card: Card;
  catalog: Catalog | null;
  keeper: boolean;
  roll?: (kind: RollKind, key: string) => void;
  resources?: () => void;
  growth?: () => void;
  backpack?: () => void;
}) {
  const [tab, setTab] = useState<SheetTab>("overview");
  const [skillQuery, setSkillQuery] = useState("");

  // When all callbacks are omitted, the sheet is a frozen snapshot and must not fetch portraits.
  const isSnapshot = !roll && !resources && !growth && !backpack;
  const cond = card.combatStatus?.condition ?? "normal";
  const major = Boolean(card.combatStatus?.major);
  const occupation = occupationLabel(card, catalog);
  const statKeys = catalog?.statKeys?.length ? catalog.statKeys : Object.keys(card.stats);
  const query = skillQuery.trim().toLowerCase();

  const filteredSkills = card.skills.filter(
    (s) => !query || [s.name, s.specialty].some((text) => text?.toLowerCase().includes(query)),
  );

  const hasActions = Boolean(resources || growth || backpack);
  const bgRows = card.profile.background?.rows ?? [];
  const bgLabels = new Map(catalog?.backgroundRows?.map((r) => [r.key, r.label]) ?? []);
  const items =
    card.profile.backpack?.items.filter((v): v is NonNullable<typeof v> => Boolean(v)) ?? [];
  const weapons = card.weapons.filter((w): w is NonNullable<typeof w> => Boolean(w));

  return (
    <div className="m3-sheet" data-snapshot={isSnapshot ? "true" : "false"}>
      <header className="m3-dossier-card">
        <div className="m3-portrait">
          <CardPortrait card={card} hold={isSnapshot} />
        </div>
        <div className="m3-identity">
          <div className="m3-identity-top">
            <h2 className="m3-name">{card.profile.name || "未命名调查员"}</h2>
            {keeper && <span className="m3-badge warn">守密人视图</span>}
          </div>
          <p className="m3-subline">
            {occupation ? `${occupation} · ` : ""}
            玩家：{card.ownerName || "—"}
          </p>
          <p className="m3-subline">
            {card.profile.age} 岁{card.profile.gender ? ` · ${card.profile.gender}` : ""}
            {card.profile.era ? ` · ${card.profile.era}` : ""}
          </p>
          <div className="m3-tags">
            <span className="m3-badge">{cardOrigin(card)}</span>
            {isSnapshot && <span className="m3-badge">封存快照</span>}
          </div>
        </div>
      </header>

      <div className="m3-tabs" role="tablist" aria-label="调查员档案分页">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "overview"}
          className="m3-tab"
          onClick={() => setTab("overview")}
        >
          <Activity size={15} />
          总览
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "skills"}
          className="m3-tab"
          onClick={() => setTab("skills")}
        >
          <Dices size={15} />
          技能
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "background"}
          className="m3-tab"
          onClick={() => setTab("background")}
        >
          <BookOpen size={15} />
          背景
        </button>
      </div>

      {tab === "overview" && (
        <div className="m3-section" role="tabpanel" aria-label="总览">
          {hasActions && (
            <div className="m3-actions">
              {resources && (
                <button type="button" className="m3-action-btn" onClick={resources}>
                  <HeartPulse size={15} />
                  更新状态
                </button>
              )}
              {growth && (
                <button type="button" className="m3-action-btn" onClick={growth}>
                  <Sparkles size={15} />
                  添加成长
                </button>
              )}
              {backpack && (
                <button type="button" className="m3-action-btn" onClick={backpack}>
                  <Backpack size={15} />
                  背包
                </button>
              )}
            </div>
          )}

          <div className="m3-section-title">
            <h3>资源与伤情</h3>
            <small>RESOURCES</small>
          </div>
          <div className="m3-resources">
            <div className="m3-res-card" data-resource="hp">
              <span className="m3-res-label">HP 生命</span>
              <span className="m3-res-val">
                {card.resources.hp}
                <small> / {card.derived.hpMax}</small>
              </span>
            </div>

            {roll ? (
              <button
                type="button"
                className="m3-res-card"
                data-resource="san"
                onClick={() => roll("sanity", "")}
              >
                <span className="m3-res-label">
                  SAN 理智
                  <Dices size={13} />
                </span>
                <span className="m3-res-val">
                  {card.resources.san}
                  <small> / {card.derived.sanMax}</small>
                </span>
              </button>
            ) : (
              <div className="m3-res-card" data-resource="san">
                <span className="m3-res-label">SAN 理智</span>
                <span className="m3-res-val">
                  {card.resources.san}
                  <small> / {card.derived.sanMax}</small>
                </span>
              </div>
            )}

            <div className="m3-res-card" data-resource="mp">
              <span className="m3-res-label">MP 魔法</span>
              <span className="m3-res-val">
                {card.resources.mp}
                <small> / {card.derived.mpMax}</small>
              </span>
            </div>

            {roll ? (
              <button
                type="button"
                className="m3-res-card"
                data-resource="luck"
                onClick={() => roll("luck", "")}
              >
                <span className="m3-res-label">
                  幸运
                  <Dices size={13} />
                </span>
                <span className="m3-res-val">
                  {card.resources.luck}
                  <small> / 初始 {card.initialLuck}</small>
                </span>
              </button>
            ) : (
              <div className="m3-res-card" data-resource="luck">
                <span className="m3-res-label">幸运</span>
                <span className="m3-res-val">
                  {card.resources.luck}
                  <small> / 初始 {card.initialLuck}</small>
                </span>
              </div>
            )}
          </div>

          <div className="m3-injury-bar">
            <span>
              <ShieldAlert size={14} style={{ verticalAlign: "-2px", marginRight: 4 }} />
              伤情状态
            </span>
            <div className="m3-tags">
              <span className={`m3-badge ${cond === "normal" ? "ok" : "danger"}`}>
                {conditionNames[cond]}
              </span>
              {major && <span className="m3-badge danger">重伤</span>}
            </div>
          </div>

          <div className="m3-derived">
            <div className="m3-derived-item">
              <small>移动力</small>
              <b>{card.derived.move}</b>
            </div>
            <div className="m3-derived-item">
              <small>伤害加值</small>
              <b>{card.derived.damageBonus}</b>
            </div>
            <div className="m3-derived-item">
              <small>体格</small>
              <b>{card.derived.build}</b>
            </div>
          </div>

          <div className="m3-section-title">
            <h3>核心属性</h3>
            <small>ATTRIBUTES</small>
          </div>
          <div className="m3-stats">
            {statKeys.map((k) => {
              const val = card.stats[k] ?? 0;
              const label = catalog?.statNames[k] ?? fallbackStatNames[k] ?? k;
              const note = catalog ? statNote(catalog, k, val) : "";
              const inner = (
                <>
                  <div className="m3-stat-head">
                    <span>
                      {label} <small>{k}</small>
                    </span>
                    <strong>{val}</strong>
                  </div>
                  <span className="m3-stat-tiers">
                    困难 {Math.floor(val / 2)} / 极难 {Math.floor(val / 5)}
                  </span>
                  {note && <span className="m3-stat-note">{note}</span>}
                </>
              );
              return roll ? (
                <button
                  key={k}
                  type="button"
                  className="m3-stat-cell"
                  data-stat={k}
                  onClick={() => roll("attribute", k)}
                >
                  {inner}
                </button>
              ) : (
                <div key={k} className="m3-stat-cell" data-stat={k}>
                  {inner}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {tab === "skills" && (
        <div className="m3-section" role="tabpanel" aria-label="技能">
          <label className="m3-search">
            <Search size={16} />
            <input
              type="search"
              placeholder="搜索技能或专长"
              aria-label="搜索技能或专长"
              value={skillQuery}
              onChange={(e) => setSkillQuery(e.target.value)}
            />
          </label>
          <small>成功率 · 下方为困难 / 极难{roll && "，点选技能发起检定"}</small>
          {filteredSkills.length === 0 ? (
            <p className="m3-empty">没有匹配的技能</p>
          ) : (
            <div className="m3-skill-list">
              {filteredSkills.map((s) => {
                const baseName = catalog ? skillName({ ...s, specialty: "" }, catalog) : s.name;
                const isOccupation = card.profile.occupationSkills.includes(s.id);
                const growthTotal = s.growth;
                const inner = (
                  <>
                    <div className="m3-skill-main">
                      <span className="m3-skill-title">
                        {baseName}
                        {s.specialty && <span className="m3-skill-spec">（{s.specialty}）</span>}
                        {isOccupation && <span className="m3-badge">本职</span>}
                        {growthTotal > 0 && <span className="m3-badge ok">+{growthTotal}</span>}
                      </span>
                    </div>
                    <div className="m3-skill-values">
                      <b>{s.value}%</b>
                      <small>
                        {Math.floor(s.value / 2)} / {Math.floor(s.value / 5)}
                      </small>
                    </div>
                  </>
                );
                return roll ? (
                  <button
                    key={s.id}
                    type="button"
                    className="m3-skill-row"
                    data-skill-id={s.id}
                    onClick={() => roll("skill", s.id)}
                  >
                    {inner}
                  </button>
                ) : (
                  <div key={s.id} className="m3-skill-row" data-skill-id={s.id}>
                    {inner}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {tab === "background" && (
        <div className="m3-section" role="tabpanel" aria-label="背景">
          <div className="m3-section-title">
            <h3>背景与档案</h3>
            <small>DOSSIER</small>
          </div>
          <div className="m3-bg-list">
            {(card.profile.residence || card.profile.birthplace) && (
              <div className="m3-bg-row">
                <header>
                  <span>
                    <UserRound size={13} style={{ verticalAlign: "-2px", marginRight: 4 }} />
                    履历地点
                  </span>
                </header>
                <p>
                  {card.profile.residence ? `居住地：${card.profile.residence}` : ""}
                  {card.profile.residence && card.profile.birthplace ? " · " : ""}
                  {card.profile.birthplace ? `出生地：${card.profile.birthplace}` : ""}
                </p>
              </div>
            )}

            {bgRows
              .filter((r) => r.value.trim())
              .map((r) => (
                <div key={r.key} className="m3-bg-row">
                  <header>
                    <span>{bgLabels.get(r.key) ?? fallbackBgLabels[r.key] ?? r.key}</span>
                    {r.marked && <span className="m3-badge warn">关键</span>}
                  </header>
                  <p>{r.value}</p>
                </div>
              ))}

            {(card.profile.background?.story || card.profile.backstory) && (
              <div className="m3-bg-row">
                <header>
                  <span>背景故事</span>
                </header>
                <p>{card.profile.background?.story || card.profile.backstory}</p>
              </div>
            )}

            <div className="m3-bg-row">
              <header>
                <span>资产与信用</span>
                <span className="m3-badge">信用评级 {card.assets.credit}</span>
              </header>
              <p>
                {card.assets.label || "—"} · 现金{" "}
                {formatMoney(card.assets.currency, card.assets.cash)}
                {" · "}资产 {formatMoney(card.assets.currency, card.assets.assets)}
                {" · "}消费水平 {formatMoney(card.assets.currency, card.assets.spending)}
              </p>
            </div>

            {(weapons.length > 0 || items.length > 0 || card.profile.possessions) && (
              <div className="m3-bg-row">
                <header>
                  <span>随身装备与物品</span>
                </header>
                <p>
                  {weapons.length > 0 &&
                    `武器：${weapons.map((w) => `${w.name}(${w.damageFormula || w.damage})`).join("、")}`}
                  {weapons.length > 0 && items.length > 0 ? "\n" : ""}
                  {items.length > 0 &&
                    `物品：${items.map((i) => `${i.name}×${i.quantity}`).join("、")}`}
                  {card.profile.possessions ? `\n随身物品备注：${card.profile.possessions}` : ""}
                </p>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
