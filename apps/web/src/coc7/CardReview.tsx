import { useState } from "react";
import { post } from "../api";
import { clearDraft, useDraftBusy, useDraftScope, useDraftState } from "../drafts";
import {
  CocDraftNotice,
  CocError,
  CocModal,
  SkillCheckList,
  occupationLabel,
  occupationSource,
  statNote,
  useCoc,
} from "./shared";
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
  const scope = useDraftScope(
    `coc-review:${scenario.id}:${participant.userId}:${participant.characterId}:${participant.currentCardVersion}:${scenario.version}`,
  );
  const [note, setNote] = useDraftState(scope, "note", participant.review?.note ?? ""),
    [busy, setBusy] = useDraftBusy(scope),
    [error, setError] = useState("");
  const occupation = catalog?.occupations.find((o) => o.id === card?.profile.occupationId);
  const stale =
    !!card &&
    (card.ownerId !== participant.userId ||
      card.id !== participant.characterId ||
      (participant.currentCardVersion !== undefined &&
        participant.currentCardVersion !== card.version));
  const manual = card?.importAudit?.filled.filter((f) => f.source === "manual") ?? [],
    computed =
      card?.importAudit?.filled.filter(
        (f) => f.source === "default" && f.field !== "occupationId",
      ) ?? [];
  async function review(decision: "approved" | "changes_requested") {
    if (!card || stale || loadError || busy) return;
    setBusy(true);
    setError("");
    try {
      await post("/coc7/scenarios/" + scenario.id + "/reviews/" + participant.userId, {
        characterId: card.id,
        cardVersion: card.version,
        decision,
        note,
      });
      clearDraft(scope);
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
      close={() => {
        if (!busy) close();
      }}
      wide
    >
      <CocError error={loadError} />
      {stale ? (
        <CocError error="报名卡已更新，请返回名单重新选择当前版本。" />
      ) : card && catalog && !loadError ? (
        <>
          <div className="abyss-review-intro">
            <span className="abyss-tag">当前版本 {card.version}</span>
            <h3>
              {card.profile.name} · {card.ownerName}
            </h3>
            <p>
              {card.profile.age} 岁 / {card.profile.era} / {cardOrigin(card)} / 属性合计{" "}
              {card.total}
            </p>
            <p>
              职业：{occupationLabel(card, catalog)}
              {card.profile.occupationTitle?.trim()
                ? `（技能点按「${occupation?.name}」计算${occupation?.book ? "，" + occupationSource(occupation) : ""}）`
                : occupation?.book
                  ? `（${occupationSource(occupation)}）`
                  : ""}{" "}
              · 性别：{card.profile.gender || "未填写"}
            </p>
            <p>
              现居：{card.profile.residence || "未填写"} · 故乡：
              {card.profile.birthplace || "未填写"}
            </p>
            <p>
              HP {card.resources.hp}/{card.derived.hpMax} · MP {card.resources.mp}/
              {card.derived.mpMax} · SAN {card.resources.san}/{card.derived.sanMax} · 幸运{" "}
              {card.resources.luck}
            </p>
            <p className="abyss-muted">
              请核对人物背景、技能、资产、背包及武器是否适合「{scenario.title}
              」（{scenario.era}）。通过后若修改角色卡，需要重新审核。
            </p>
          </div>
          {catalog.statKeys.some((k) => card.stats[k] > 99) && (
            <p className="abyss-error" role="note">
              属性超过 99：
              {catalog.statKeys
                .filter((k) => card.stats[k] > 99)
                .map((k) => `${catalog.statNames[k]} ${card.stats[k]}`)
                .join("、")}
              。请确认本剧本是否允许。
            </p>
          )}
          {card.importAudit && (
            <section className="abyss-import-audit" aria-label="导入核对">
              {manual.length > 0 && (
                <p className="abyss-error" role="note">
                  导入时玩家手动补填（不是来自表格）：
                  {manual
                    .map(
                      (f) =>
                        `${f.label} ${f.value}` +
                        (f.sheetValue ? `（表格为“${f.sheetValue}”）` : ""),
                    )
                    .join("、")}
                  。
                </p>
              )}
              {computed.length > 0 && (
                <p className="abyss-muted">
                  表格未提供、按属性计算：
                  {computed.map((f) => `${f.label} ${f.value}`).join("、")}。
                </p>
              )}
              <SkillCheckList checks={card.importAudit.skillChecks} title="导入时的技能检查" />
            </section>
          )}
          <div className="abyss-attributes review">
            {catalog.statKeys.map((k) => {
              const over = card.stats[k] > 99;
              const typed = manual.some((f) => f.field === k);
              return (
                <div key={k} className={over ? "over-limit" : undefined}>
                  <small>{catalog.statNames[k]}</small>
                  <strong>{card.stats[k]}</strong>
                  {over && <em>超过 99</em>}
                  {typed && <em className="typed">手动补填</em>}
                  <p>{statNote(catalog, k, card.stats[k])}</p>
                </div>
              );
            })}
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
            <CocDraftNotice scope={scope} locked={busy} />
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
