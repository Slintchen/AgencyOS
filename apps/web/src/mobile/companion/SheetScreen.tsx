import { useState } from "react";
import { conditionNames } from "../../coc7/Recovery";
import { occupationLabel, skillName } from "../../coc7/shared";
import type { Card, Catalog, Scenario } from "../../coc7/types";
import { isCocScenarioKeeper } from "../../platform/permissions";
import "./sheetScreen.css";

type Props = {
  scenario: Scenario;
  cards: Card[];
  catalog: Catalog | null;
  keeper: boolean;
  me: string;
  locked?: boolean;
};

/** Keep only the selection, never a copy of a card that may have left the room. */
export default function SheetScreen({ scenario, cards, catalog, keeper, me }: Props) {
  const [selected, select] = useState("");
  const frozen = scenario.status === "completed" && scenario.snapshotStatus === "frozen";
  const visible = scenario.status === "active" || frozen ? cards : [];
  const canSwitch = keeper && isCocScenarioKeeper(scenario, me);
  const seat = me && scenario.participants.find((p) => p.userId === me);
  const card = canSwitch
    ? (visible.find((c) => c.id === selected) ?? visible[0])
    : seat && visible.find((c) => c.id === seat.characterId && c.ownerId === me);

  if (!card)
    return (
      <div className="companion-sheet" role="status">
        {scenario.status === "completed" ? "暂无可查看的调查员快照。" : "暂无可查看的调查员卡。"}
      </div>
    );

  const { profile, resources, derived, combatStatus } = card;
  const stats = catalog?.statKeys.length ? catalog.statKeys : Object.keys(card.stats);
  const gear = [
    ...card.weapons.map((w) => w && `${w.name} · ${w.damageFormula || w.damage}`),
    ...(profile.backpack?.items ?? []).map((item) => item && `${item.name} × ${item.quantity}`),
  ].filter(Boolean);
  return (
    <div className="companion-sheet" key={card.id}>
      <section aria-label="调查员概况">
        <div className="cs-head">
          <strong>{frozen ? `结团快照 · 版本 ${card.version}` : "调查员档案 · 只读"}</strong>
          {canSwitch && (
            <select
              aria-label="切换调查员"
              value={card.id}
              onChange={(e) => select(e.target.value)}
            >
              {visible.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.profile.name || "未命名调查员"} · {c.ownerName}
                </option>
              ))}
            </select>
          )}
        </div>
        <h2>{profile.name || "未命名调查员"}</h2>
        <div>
          {[occupationLabel(card, catalog), `${profile.age} 岁`, profile.gender, profile.era]
            .filter(Boolean)
            .join(" · ")}
        </div>
        <dl className="cs-values">
          <div>
            <dt>生命 HP</dt>
            <dd>
              {resources.hp} / {derived.hpMax}
            </dd>
          </div>
          <div>
            <dt>理智 SAN</dt>
            <dd>
              {resources.san} / {derived.sanMax}
            </dd>
          </div>
          <div>
            <dt>魔法 MP</dt>
            <dd>
              {resources.mp} / {derived.mpMax}
            </dd>
          </div>
          <div>
            <dt>幸运</dt>
            <dd>{resources.luck}</dd>
          </div>
        </dl>
        <div className="cs-status">
          {combatStatus && (
            <strong data-hurt={combatStatus.major || combatStatus.condition !== "normal"}>
              {conditionNames[combatStatus.condition]}
              {combatStatus.major && " · 重伤"}
            </strong>
          )}
          <span>移动 {derived.move}</span>
          <span>体格 {derived.build}</span>
          <span>伤害加值 {derived.damageBonus}</span>
        </div>
        <h3>核心属性</h3>
        <dl className="cs-values">
          {stats.map((key) => (
            <div key={key}>
              <dt>
                {catalog?.statNames[key]} {key}
              </dt>
              <dd>{card.stats[key] ?? "—"}</dd>
            </div>
          ))}
        </dl>
        {(gear.length > 0 || profile.possessions) && (
          <details>
            <summary>随身装备与物品</summary>
            {gear.join("、")}
            {profile.possessions && <p>{profile.possessions}</p>}
          </details>
        )}
      </section>
      <Skills card={card} catalog={catalog} />
    </div>
  );
}

function Skills({ card, catalog }: { card: Card; catalog: Catalog | null }) {
  const [query, setQuery] = useState("");
  const term = query.trim().toLowerCase();
  const matches = card.skills
    .map((s) => ({
      skill: s,
      name: catalog ? skillName(s, catalog) : s.specialty ? `${s.name}（${s.specialty}）` : s.name,
    }))
    .filter(({ name }) => name.toLowerCase().includes(term));
  return (
    <section aria-label="调查员技能">
      <div className="cs-search">
        <input
          type="search"
          aria-label="搜索技能或专长"
          placeholder="搜索技能或专长"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <div className="cs-row">
          <strong aria-live="polite">技能 · {matches.length}</strong>
          <span>常规</span>
          <span>困难</span>
          <span>极难</span>
        </div>
      </div>
      {matches.length === 0 && <p>{term ? "没有匹配的技能" : "暂无技能记录"}</p>}
      {matches.map(({ skill, name }) => (
        <div key={skill.id} className="cs-row">
          <span>
            {name}
            {card.profile.occupationSkills.includes(skill.id) && <small> 本职</small>}
          </span>
          <b>{skill.value}</b>
          <span>{Math.floor(skill.value / 2)}</span>
          <span>{Math.floor(skill.value / 5)}</span>
        </div>
      ))}
    </section>
  );
}
