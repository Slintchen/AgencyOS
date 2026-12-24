import type { ReactNode } from "react";
import { Axe, UserRound } from "lucide-react";
import type { PaperModel } from "./model";

export function Panel({
  title,
  children,
  className = "",
}: {
  title: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`pc-frame ${className}`}>
      <div className="pc-inset">
        <div className="pc-title">{title}</div>
        <div className="pc-content">{children}</div>
      </div>
    </section>
  );
}

const abilities = {
  str: ["力量", "运动"],
  dex: ["敏捷", "体操", "巧手", "隐匿"],
  con: ["体质"],
  int: ["智力", "奥秘", "历史", "调查", "自然", "宗教"],
  wis: ["感知", "驯兽", "洞悉", "医药", "察觉", "生存"],
  cha: ["魅力", "欺瞒", "威吓", "表演", "游说"],
};

function Ability({ card, id }: { card: PaperModel; id: keyof typeof abilities }) {
  const [name, ...skills] = abilities[id];
  return (
    <Panel title={name} className="pc-ability">
      <div className="pc-score">
        <span>
          <strong>{card.text(id)}</strong>属性值
        </span>
        <span>
          <b>{card.modifiers.get(name) ?? "—"}</b>调整值
        </span>
      </div>
      <div className="pc-check">
        <span>◇ 豁免</span>
        <b>{card.saves.get(name) ?? "—"}</b>
      </div>
      {skills.map((skill) => (
        <div className="pc-check" key={skill}>
          <span>▫ {skill}</span>
          <b>{card.skills.get(skill) ?? "—"}</b>
        </div>
      ))}
    </Panel>
  );
}

function DeathTrack({ value }: { value: unknown }) {
  if (typeof value !== "number" || value < 0 || value > 3 || !Number.isInteger(value))
    return <>—</>;
  return (
    <span aria-label={`${value} 次`}>
      {"●".repeat(value)}
      {"○".repeat(3 - value)}
    </span>
  );
}

function Tags({ items }: { items: string[] }) {
  return items.length ? (
    <div className="pc-tags">
      {items.map((item, i) => (
        <span key={i}>{item}</span>
      ))}
    </div>
  ) : (
    <>—</>
  );
}

export function Front({
  card,
  name,
  edition,
}: {
  card: PaperModel;
  name: string;
  edition?: string;
}) {
  const { text, raw, signed, names, career } = card;
  return (
    <div className="pc-front">
      <div className="pc-header">
        <div className="pc-profile">
          <Panel title="角色名" className="pc-side pc-name">
            {name || "—"}
          </Panel>
          <Panel title="背景">{text("background")}</Panel>
          <Panel title="职业">{career}</Panel>
          <Panel title={edition === "2014" ? "种族" : "物种"}>{text("species")}</Panel>
          <Panel title="子职">{text("subclass")}</Panel>
        </div>
        <div className="pc-stack">
          <Panel title="总等级" className="pc-side pc-stat">
            <strong>{text("level")}</strong>LEVEL
          </Panel>
          <Panel
            title={
              <>
                护甲
                <br />
                等级
              </>
            }
            className="pc-side pc-stat"
          >
            <strong>{text("ac")}</strong>AC
          </Panel>
        </div>
        <div className="pc-stack pc-life">
          <Panel title="生命值">
            <span>
              当前 / 上限
              <b>
                {text("hp")} / {text("hpMax")}
              </b>
            </span>
            <span>
              临时<b>{text("tempHp")}</b>
            </span>
          </Panel>
          <Panel title="生命骰" className="pc-side">
            {text("hitDiceLeft")}
          </Panel>
        </div>
        <Panel title="头像" className="pc-portrait">
          <UserRound aria-hidden="true" />
        </Panel>
      </div>
      <div className="pc-rule">
        DND 五版角色卡{edition && ` · ${edition}`}
        <span>{text("scoreMethod")}</span>
      </div>
      <div className="pc-grid">
        <div className="pc-abilities">
          <div className="pc-stack">
            <Panel title="死亡豁免" className="pc-death">
              <div>
                成功 <DeathTrack value={raw("deathSuccesses")} />
              </div>
              <div>
                失败 <DeathTrack value={raw("deathFailures")} />
              </div>
            </Panel>
            <Panel title="熟练加值" className="pc-number">
              {signed("proficiencyBonus")}
            </Panel>
            <Ability card={card} id="str" />
            <Ability card={card} id="dex" />
            <Ability card={card} id="con" />
          </div>
          <div className="pc-stack">
            <Ability card={card} id="int" />
            <Ability card={card} id="wis" />
            <Ability card={card} id="cha" />
          </div>
          <Panel title="装备训练与其他熟练" className="pc-proficiencies pc-notes">
            <div>{text("classTraining")}</div>
            <div>工具 {text("toolTraining")}</div>
            <div>语言 {text("languages")}</div>
          </Panel>
        </div>
        <div className="pc-record">
          <div className="pc-metrics">
            <Panel title="先攻">{signed("initiative")}</Panel>
            <Panel title="速度">
              {text("walkFeet")} <small>尺</small>
            </Panel>
            <Panel title="体型">{text("size")}</Panel>
            <Panel title="被动察觉">{text("passivePerception")}</Panel>
          </div>
          <Panel title="快捷栏" className="pc-notes pc-quick">
            <Axe aria-hidden="true" />
            <div>
              <b>武器与攻击</b> {text("mainAttack")}
            </div>
            <div>
              <b>职业资源</b> {text("classResources")}
            </div>
            <div>
              <b>{edition === "2014" ? "灵感" : "英雄灵感"}</b> {text("inspiration")} ·
              {text("lifeStatus")}
            </div>
          </Panel>
          <Panel title="特性" className="pc-notes">
            <div>
              <b>{text("species")}</b> {text("speciesGuide")}
            </div>
            <div>
              <b>{career}</b> {text("classProgress")}
            </div>
            <div>
              <b>子职 {text("subclass")}</b> <Tags items={names("features")} />
            </div>
          </Panel>
          <div className="pc-bottom">
            <Panel title="背景与专长" className="pc-notes">
              <div>
                <b>{text("background")}</b>
              </div>
              <div>{text("backgroundGuide")}</div>
              <div>{text("originNotes")}</div>
            </Panel>
            <Panel title="已知法术" className="pc-notes">
              <div>{text("slotSummary")}</div>
              <Tags items={names("spells")} />
            </Panel>
          </div>
        </div>
      </div>
    </div>
  );
}
