import { useState } from "react";
import { conditionNames } from "./Recovery";
import { SheetSections } from "./SheetSections";
import { CocModal, occupationLabel } from "./shared";
import type { Card, Catalog } from "./types";

/** Only the archived room payload. In particular, never follow a portrait or live sheet URL. */
export function Snapshot({ card, catalog }: { card: Card; catalog: Catalog | null }) {
  const [open, setOpen] = useState(false);
  const { profile, resources, derived, combatStatus } = card;
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        查看结团快照 · 版本 {card.version}
      </button>
      {open && (
        <CocModal title={`结团快照 · ${profile.name}`} close={() => setOpen(false)} wide>
          <div className="abyss-review-intro">
            <span className="abyss-tag">只读 · 版本 {card.version}</span>
            <h3>
              {occupationLabel(card, catalog)} · {card.ownerName}
            </h3>
            <p>
              {profile.age} 岁 / {profile.gender || "未填写"} / {profile.era}
            </p>
            <p>
              现居：{profile.residence || "未填写"} · 故乡：{profile.birthplace || "未填写"}
            </p>
            <p>
              HP {resources.hp}/{derived.hpMax} · MP {resources.mp}/{derived.mpMax} · SAN{" "}
              {resources.san}/{derived.sanMax} · 幸运 {resources.luck}
            </p>
            <p>
              移动 {derived.move} · 体格 {derived.build} · 伤害加值 {derived.damageBonus}
              {combatStatus &&
                ` · ${conditionNames[combatStatus.condition]}${combatStatus.major ? "、重伤" : ""}`}
            </p>
          </div>
          <div className="abyss-attributes review">
            {Object.entries(card.stats).map(([key, value]) => (
              <div key={key}>
                <small>{catalog?.statNames[key] ?? key}</small>
                <strong>{value}</strong>
              </div>
            ))}
          </div>
          <details>
            <summary>技能与成长</summary>
            <div className="abyss-sheet-scroll abyss-review-skills">
              <table>
                <thead>
                  <tr>
                    <th>技能</th>
                    <th>成功率</th>
                    <th>成长</th>
                  </tr>
                </thead>
                <tbody>
                  {card.skills.map((skill) => (
                    <tr key={skill.id}>
                      <td>
                        {skill.name}
                        {skill.specialty && `（${skill.specialty}）`}
                      </td>
                      <td>{skill.value}%</td>
                      <td>{skill.growth}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
          {profile.backstory && profile.background.story !== profile.backstory && (
            <pre className="abyss-npc-source">{profile.backstory}</pre>
          )}
          {catalog ? (
            <SheetSections
              profile={profile}
              catalog={catalog}
              card={card}
              stats={card.stats}
              change={() => {}}
              readonly
            />
          ) : (
            <p className="abyss-muted">尚未载入规则目录，暂时无法展示背包、资产与背景。</p>
          )}
        </CocModal>
      )}
    </>
  );
}
