import { Dices, Pencil } from "lucide-react";
import type { RollPreset } from "../coc7/Rolls";
import { skillName } from "../coc7/shared";
import type { Card, Catalog } from "../coc7/types";

const common = ["侦查", "侦察", "聆听", "图书馆使用", "心理学", "闪避", "急救"];

/** Choose from the live room sheet, never invent a missing skill or a default score. */
export function CocQuickChecks({
  card,
  catalog,
  check,
  update,
}: {
  card: Card;
  catalog: Catalog | null;
  check: (preset: RollPreset) => void;
  update?: () => void;
}) {
  const skills = card.skills
    .filter((skill) => common.includes(skill.name))
    .sort((a, b) => common.indexOf(a.name) - common.indexOf(b.name))
    .slice(0, 3);
  const hp = `HP ${card.resources.hp}/${card.derived.hpMax}`;
  const san = `SAN ${card.resources.san}/${card.derived.sanMax}`;
  const roll = (kind: RollPreset["kind"], key = "") => check({ characterId: card.id, kind, key });
  return (
    <section className="coc30-checks" aria-label="调查员快捷检定">
      <div className="coc30-row">
        {update ? (
          <button type="button" onClick={update} aria-label={`${hp}，调整状态`}>
            <Pencil size={14} /> {hp}
          </button>
        ) : (
          <span>{hp}</span>
        )}
        {catalog ? (
          <button type="button" onClick={() => roll("sanity")} aria-label={`${san}，发起理智检定`}>
            <Dices size={16} /> {san}
          </button>
        ) : (
          <span>{san}</span>
        )}
      </div>
      {catalog && skills.length > 0 && (
        <div className="coc30-row">
          {skills.map((skill) => (
            <button type="button" key={skill.id} onClick={() => roll("skill", skill.id)}>
              {skillName(skill, catalog)} <b>{skill.value}%</b>
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
