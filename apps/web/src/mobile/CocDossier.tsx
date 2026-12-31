import { useEffect, useState } from "react";
import { BookOpen, Brain, ChevronLeft, Swords, X } from "lucide-react";
import { CocModal } from "../coc7/shared";
import type { Card, Catalog, Scenario } from "../coc7/types";
import type { RollPreset } from "../coc7/Rolls";
import { InvestigatorRoster, InvestigatorSheet } from "./InvestigatorSheet";
import { CocQuickChecks } from "./CocQuickChecks";
import "./dossier.css";
import "./coc30.css";

export function useDossier() {
  const [query] = useState(() => window.matchMedia("(min-width: 760px)"));
  const [wide, setWide] = useState(query.matches);
  const [opened, setOpened] = useState<boolean>();
  useEffect(() => {
    const sync = () => setWide(query.matches);
    query.addEventListener("change", sync);
    return () => query.removeEventListener("change", sync);
  }, [query]);
  return { wide, open: opened ?? wide, setOpened };
}

type Props = {
  scenario: Scenario;
  cards: Card[];
  catalog: Catalog | null;
  keeper: boolean;
  me: string;
  dock: ReturnType<typeof useDossier>;
  occupied: boolean;
  check: (preset: RollPreset) => void;
  update: (card: Card) => void;
  grow: (card: Card) => void;
  pack: (id: string) => void;
  mind?: (id: string) => void;
  battle: () => void;
  rules: () => void;
};

/** Never fetch a live card here. Even a frozen sheet comes only from the current room. */
export function CocDossier({
  scenario,
  cards,
  catalog,
  keeper,
  me,
  dock,
  occupied,
  check,
  update,
  grow,
  pack,
  mind,
  battle,
  rules,
}: Props) {
  const [selected, select] = useState("");
  if (!dock.open || (!dock.wide && occupied)) return null;
  const active = scenario.status === "active";
  const visible = active || scenario.snapshotStatus === "frozen" ? cards : [];
  const card = visible.find((c) => (keeper ? c.id === selected : c.ownerId === me));
  const title = !active ? "结团快照" : keeper ? "主持台" : "调查员卡";
  const close = () => dock.setOpened(false);
  function action(run: () => void) {
    // Keep a wide rail, but do not open a second modal on rotation during an action.
    dock.setOpened(undefined);
    run();
  }
  const contents = (
    <div className="m3-dossier" key={card?.id ?? "team"}>
      <div className="m3-tools">
        {keeper && card && (
          <button type="button" onClick={() => select("")}>
            <ChevronLeft size={16} />
            队伍
          </button>
        )}
        {active && (
          <button type="button" onClick={() => action(battle)}>
            <Swords size={16} />
            战斗
          </button>
        )}
        {active && mind && (
          <button type="button" onClick={() => action(() => mind(card?.id ?? ""))}>
            <Brain size={16} />
            理智与疯狂
          </button>
        )}
        {active && (
          <button type="button" onClick={() => action(rules)}>
            <BookOpen size={16} />
            速查表
          </button>
        )}
      </div>
      {!active && (
        <p className="abyss-muted">
          只读 · {card ? `封存版本 ${card.version}` : "仅显示结团时保存的资料"}
        </p>
      )}
      {active && card && (
        <CocQuickChecks
          card={card}
          catalog={catalog}
          check={(preset) => action(() => check(preset))}
          update={keeper ? () => action(() => update(card)) : undefined}
        />
      )}
      {card ? (
        <InvestigatorSheet
          card={card}
          catalog={catalog}
          keeper={keeper}
          roll={
            active && catalog
              ? (kind, key) => action(() => check({ characterId: card.id, kind, key }))
              : undefined
          }
          resources={active && keeper ? () => action(() => update(card)) : undefined}
          growth={
            active && keeper && card.skills.length ? () => action(() => grow(card)) : undefined
          }
          backpack={active ? () => action(() => pack(card.id)) : undefined}
        />
      ) : active && keeper && visible.length ? (
        <div className="coc30-team">
          {visible.map((member) => (
            <div key={member.id}>
              <InvestigatorRoster cards={[member]} select={select} />
              <div className="coc30-row" role="group" aria-label={member.profile.name}>
                <button type="button" onClick={() => action(() => update(member))}>
                  调整 HP / SAN
                </button>
                {catalog && (
                  <button
                    type="button"
                    onClick={() =>
                      action(() => check({ characterId: member.id, kind: "sanity", key: "" }))
                    }
                  >
                    理智检定
                  </button>
                )}
                {mind && (
                  <button type="button" onClick={() => action(() => mind(member.id))}>
                    疯狂管理
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      ) : keeper && visible.length ? (
        <InvestigatorRoster cards={visible} select={select} />
      ) : (
        <p>{active ? "暂无可用的调查员卡。" : "本桌未保存可用的人物卡快照。"}</p>
      )}
    </div>
  );
  if (!dock.wide)
    return (
      <CocModal title={title} close={close}>
        {contents}
      </CocModal>
    );
  return (
    <aside className="m3-rail" aria-label={title}>
      <header>
        {title}
        <button type="button" aria-label="收起侧栏" onClick={close}>
          <X size={20} />
        </button>
      </header>
      {contents}
    </aside>
  );
}
