import { useState } from "react";
import { post } from "../api";
import { CocError, CocModal, useCoc } from "./shared";
import { SheetSections } from "./SheetSections";
import { cardOrigin } from "./types";
import type { Card, Catalog, Scenario } from "./types";

export function CardReview({
  scenario,
  participant,
  close,
  saved,
}: {
  scenario: Scenario;
  participant: Scenario["participants"][number];
  close: () => void;
  saved: () => void;
}) {
  const {
      data: card,
      error: loadError,
      refresh,
    } = useCoc<Card>("/characters/" + participant.characterId),
    { data: catalog } = useCoc<Catalog>("/catalog");
  const [note, setNote] = useState(participant.review?.note ?? ""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  async function review(decision: "approved" | "changes_requested") {
    if (!card) return;
    setBusy(true);
    setError("");
    try {
      await post(
        "/coc7/scenarios/" + scenario.id + "/reviews/" + participant.userId,
        { characterId: card.id, cardVersion: card.version, decision, note },
      );
      saved();
    } catch (e) {
      setError((e as Error).message);
      await refresh();
    } finally {
      setBusy(false);
    }
  }
  return (
    <CocModal
      title={"角色卡合规审核 · " + participant.characterName}
      close={close}
      wide
    >
      <CocError error={loadError} />
      {card && catalog ? (
        <>
          <div className="abyss-review-intro">
            <span className="abyss-tag">当前版本 {card.version}</span>
            <h3>
              {card.profile.name} · {card.ownerName}
            </h3>
            <p>
              {card.profile.age} 岁 / {card.profile.era} / {cardOrigin(card)} /
              属性合计 {card.total}
            </p>
            <p>
              职业：
              {
                catalog.occupations.find(
                  (o) => o.id === card.profile.occupationId,
                )?.name
              }{" "}
              · 性别：{card.profile.gender || "未填写"}
            </p>
            <p>
              现居：{card.profile.residence || "未填写"} · 故乡：
              {card.profile.birthplace || "未填写"}
            </p>
            <p>
              HP {card.resources.hp}/{card.derived.hpMax} · MP{" "}
              {card.resources.mp}/{card.derived.mpMax} · SAN{" "}
              {card.resources.san}/{card.derived.sanMax} · 幸运{" "}
              {card.resources.luck}
            </p>
            <p className="abyss-muted">
              请核对人物背景、技能、资产、背包及武器是否适合「{scenario.title}
              」（{scenario.era}）。通过后若修改角色卡，需要重新审核。
            </p>
          </div>
          <div className="abyss-attributes review">
            {catalog.statKeys.map((k) => (
              <div key={k}>
                <small>{catalog.statNames[k]}</small>
                <strong>{card.stats[k]}</strong>
              </div>
            ))}
          </div>
          <div className="abyss-sheet-scroll abyss-review-skills">
            <table>
              <thead>
                <tr>
                  <th>技能</th>
                  <th>成功率</th>
                  <th>困难／极难</th>
                </tr>
              </thead>
              <tbody>
                {card.skills
                  .filter((s) => s.value > 0)
                  .map((s) => (
                    <tr key={s.id}>
                      <td>
                        {s.name}
                        {s.specialty ? "（" + s.specialty + "）" : ""}
                      </td>
                      <td>{s.value}%</td>
                      <td>
                        {Math.floor(s.value / 2)} / {Math.floor(s.value / 5)}
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
          <SheetSections
            key={card.version}
            profile={card.profile}
            card={card}
            catalog={catalog}
            stats={card.stats}
            change={() => {}}
            readonly
          />
          <div className="abyss-review-decision">
            <label>
              审核意见（退回时必填）
              <textarea
                maxLength={1500}
                rows={3}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="例如：请移除与中世纪背景不符的现代武器"
              />
            </label>
            <CocError error={error} />
            <div className="abyss-actions">
              <button
                className="abyss-primary"
                disabled={busy}
                onClick={() => void review("approved")}
              >
                通过当前版本
              </button>
              <button
                className="abyss-danger"
                disabled={busy || !note.trim()}
                onClick={() => void review("changes_requested")}
              >
                退回修改
              </button>
            </div>
          </div>
        </>
      ) : (
        !loadError && <p>正在读取完整档案…</p>
      )}
    </CocModal>
  );
}
