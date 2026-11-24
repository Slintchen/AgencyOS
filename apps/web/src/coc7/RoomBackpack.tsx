import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { Backpack, Eye, Hand, PackagePlus, PackageMinus, Swords } from "lucide-react";
import { api, post } from "../api";
import { clearDraft, useDraftBusy, useDraftRef, useDraftScope, useDraftState } from "../drafts";
import { CocDraftNotice, CocError, CocModal } from "./shared";
import type { Card } from "./types";
import "./room-backpack.css";

type Action = "show" | "use" | "add" | "remove";
type Item = NonNullable<Card["profile"]["backpack"]["items"][number]>;
type Attempt = { signature: string; body: Record<string, unknown> };

const itemKey = (item: Item | null | undefined) =>
  item ? JSON.stringify([item.name, item.icon]) : "";

export function RoomBackpack({
  card,
  scenarioId,
  keeper,
  active,
  close,
  saved,
}: {
  card: Card;
  scenarioId: string;
  keeper: boolean;
  active: boolean;
  close: () => void;
  saved: (card: Card) => void;
}) {
  const scope = useDraftScope(`coc-backpack:${scenarioId}:${card.id}`);
  const [current, setCurrent] = useState(card),
    [chosen, setSlot] = useDraftState<number | null>(scope, "slot", null),
    [target, setTarget] = useDraftState(scope, "target", ""),
    [action, setAction] = useDraftState<Action>(scope, "action", "show"),
    [quantity, setQuantity] = useDraftState(scope, "quantity", 1),
    [consumable, setConsumable] = useDraftState<"" | "yes" | "no">(scope, "consumable", ""),
    [name, setName] = useDraftState(scope, "name", ""),
    [icon, setIcon] = useDraftState(scope, "icon", "📦"),
    [reason, setReason] = useDraftState(scope, "reason", ""),
    [lossKind, setLossKind] = useDraftState<"lost" | "damaged">(scope, "lossKind", "lost"),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [busy, setBusy] = useDraftBusy(scope);
  const attempt = useDraftRef<Attempt | null>(scope, "attempt", null);
  useEffect(() => {
    setCurrent((previous) => (card.version >= previous.version ? card : previous));
  }, [card]);
  const items = current.profile.backpack.items;
  // The action was prepared for one item: once its slot holds another, it no longer applies.
  const replaced = chosen !== null && itemKey(items[chosen]) !== target;
  const slot = replaced ? null : chosen;
  const item = slot === null ? null : items[slot];
  function edited() {
    attempt.current = null;
    setError("");
    setNotice("");
  }
  function selectSlot(index: number) {
    edited();
    setSlot(index);
    setTarget(itemKey(items[index]));
    setAction(items[index] ? "show" : "add");
    setQuantity(1);
    setConsumable("");
    setName(items[index]?.name ?? "");
    setIcon(items[index]?.icon || "📦");
    setReason("");
    setLossKind("lost");
  }
  function selectAction(next: Action) {
    edited();
    setAction(next);
    setQuantity(1);
    setReason("");
    setConsumable("");
    setName(item?.name ?? "");
    setIcon(item?.icon || "📦");
  }
  const occupiedConflict =
    action === "add" &&
    !!item &&
    (name.trim() !== item.name || (icon.trim() || "📦") !== (item.icon || "📦"));
  const quantityValid =
    Number.isInteger(quantity) &&
    quantity > 0 &&
    (action === "add"
      ? quantity + (item?.quantity ?? 0) <= 99999
      : !!item && quantity <= item.quantity);
  const valid =
    active &&
    slot !== null &&
    quantityValid &&
    !occupiedConflict &&
    (action === "add"
      ? keeper && !!name.trim() && !!reason.trim()
      : action === "remove"
        ? keeper && !!reason.trim()
        : action === "use"
          ? consumable !== ""
          : true);
  async function sendAttempt(request: Attempt) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const updated = await post<Card>(
        "/coc7/scenarios/" + scenarioId + "/characters/" + current.id + "/backpack",
        request.body,
      );
      setCurrent(updated);
      saved(updated);
      clearDraft(scope);
      setNotice(
        {
          show: "物品已向本次调查的所有人展示。",
          use: "物品使用已记录。",
          add: "物品已放入背包，并向所有人公告。",
          remove: request.body.lossKind === "lost" ? "物品遗失已记录。" : "物品损坏已记录。",
        }[request.body.action as Action],
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function reload() {
    setBusy(true);
    setError("");
    try {
      const updated = await api<Card>("/coc7/characters/" + current.id);
      setCurrent(updated);
      saved(updated);
      clearDraft(scope);
      setNotice("已读取最新背包，请重新选择物品。");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!valid || slot === null) return;
    const fields = {
      action,
      slot,
      ...(action === "add"
        ? {
            item: {
              name: name.trim(),
              quantity,
              icon: icon.trim() || "📦",
            } as Item,
          }
        : { quantity }),
      ...(reason.trim() ? { reason: reason.trim() } : {}),
      ...(action === "use" ? { consumable: consumable === "yes" } : {}),
      ...(action === "remove" ? { lossKind } : {}),
    };
    const signature = JSON.stringify(fields);
    if (attempt.current?.signature !== signature)
      attempt.current = {
        signature,
        body: {
          ...fields,
          version: current.version,
          operationId: crypto.randomUUID(),
        },
      };
    await sendAttempt(attempt.current);
  }
  return (
    <CocModal
      title={"随身背包 · " + current.profile.name}
      close={() => {
        if (!busy) close();
      }}
      wide
    >
      <div className="abyss-room-pack-head">
        <p>
          随身物品 <b>{items.filter(Boolean).length} / 10</b>
        </p>
        <span className="abyss-tag">
          {active ? (keeper ? "守密人物资管理" : "调查中") : "记录已封存"}
        </span>
      </div>
      <p className="abyss-muted">
        {active
          ? keeper
            ? "选择物品，可展示、使用，或记录交付、遗失与损坏。所有操作会写入本次调查记录。"
            : "选择物品，向同伴展示或记录使用。消耗品将在确认使用后扣除数量。"
          : "调查已经结束，背包仅供查看。"}
      </p>
      {replaced ? (
        <p className="abyss-conflict" role="alert">
          第 {chosen + 1} 格的物品已经变化，之前填写的操作不再适用，请重新选择。
        </p>
      ) : (
        <CocDraftNotice scope={scope} locked={busy} />
      )}
      <fieldset className="abyss-room-pack-controls" disabled={busy}>
        <div className="abyss-item-grid abyss-room-pack-grid">
          {items.map((entry, index) => (
            <button
              key={index}
              type="button"
              className={"abyss-item-slot " + (slot === index ? "selected" : "")}
              onClick={() => selectSlot(index)}
              aria-label={
                "背包物品槽 " +
                (index + 1) +
                (entry ? " " + entry.name + " 数量 " + entry.quantity : " 空")
              }
            >
              <small>{String(index + 1).padStart(2, "0")}</small>
              <span className="item-icon">{entry?.icon || <Backpack size={25} />}</span>
              <b>{entry?.name || "空物品槽"}</b>
              {entry && <span className="item-quantity">×{entry.quantity}</span>}
            </button>
          ))}
        </div>
        {slot !== null && (
          <section className="abyss-room-item-action">
            <header>
              <div>
                <small>ITEM / SLOT {String(slot + 1).padStart(2, "0")}</small>
                <h3>
                  {item ? (
                    <>
                      {item.icon} {item.name} <span>×{item.quantity}</span>
                    </>
                  ) : (
                    "空物品槽"
                  )}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => {
                  edited();
                  clearDraft(scope);
                }}
              >
                收起
              </button>
            </header>
            {active && (item || keeper) ? (
              <>
                <div className="abyss-room-pack-tabs" role="group" aria-label="物品操作">
                  {item && (
                    <>
                      <button
                        type="button"
                        aria-pressed={action === "show"}
                        onClick={() => selectAction("show")}
                      >
                        <Eye size={16} />
                        展示
                      </button>
                      <button
                        type="button"
                        aria-pressed={action === "use"}
                        onClick={() => selectAction("use")}
                      >
                        <Hand size={16} />
                        使用
                      </button>
                    </>
                  )}
                  {keeper && (
                    <>
                      <button
                        type="button"
                        aria-pressed={action === "add"}
                        onClick={() => selectAction("add")}
                      >
                        <PackagePlus size={16} />
                        {item ? "追加同种物品" : "添加物品"}
                      </button>
                      {item && (
                        <button
                          type="button"
                          aria-pressed={action === "remove"}
                          onClick={() => selectAction("remove")}
                        >
                          <PackageMinus size={16} />
                          遗失／损坏
                        </button>
                      )}
                    </>
                  )}
                </div>
                <form onSubmit={submit}>
                  {action === "add" && (
                    <div className="abyss-form-grid">
                      <label>
                        物品名称
                        <input
                          aria-label="新增物品名称"
                          required
                          maxLength={100}
                          value={name}
                          onChange={(e) => {
                            edited();
                            setName(e.target.value);
                          }}
                        />
                      </label>
                      <label>
                        物品外观（Emoji）
                        <input
                          aria-label="新增物品外观"
                          maxLength={16}
                          value={icon}
                          onChange={(e) => {
                            edited();
                            setIcon(e.target.value);
                          }}
                        />
                      </label>
                    </div>
                  )}
                  {action === "use" && (
                    <fieldset className="abyss-room-consumable">
                      <legend>这件物品是消耗品吗？</legend>
                      <label className="abyss-check">
                        <input
                          type="radio"
                          name="consumable"
                          value="yes"
                          checked={consumable === "yes"}
                          onChange={() => {
                            edited();
                            setConsumable("yes");
                          }}
                        />
                        是，使用后扣减数量
                      </label>
                      <label className="abyss-check">
                        <input
                          type="radio"
                          name="consumable"
                          value="no"
                          checked={consumable === "no"}
                          onChange={() => {
                            edited();
                            setConsumable("no");
                          }}
                        />
                        否，只记录使用
                      </label>
                    </fieldset>
                  )}
                  <div className="abyss-form-grid">
                    <label>
                      {
                        {
                          show: "展示数量",
                          use: "使用数量",
                          add: "添加数量",
                          remove: "移除数量",
                        }[action]
                      }
                      <input
                        aria-label="本次数量"
                        type="number"
                        required
                        min={1}
                        max={
                          action === "add" ? 99999 - (item?.quantity ?? 0) : (item?.quantity ?? 1)
                        }
                        value={quantity}
                        onChange={(e) => {
                          edited();
                          setQuantity(Number(e.target.value));
                        }}
                      />
                    </label>
                    {action === "remove" && (
                      <label>
                        物品遭遇
                        <select
                          aria-label="物品遭遇"
                          value={lossKind}
                          onChange={(e) => {
                            edited();
                            setLossKind(e.target.value as "lost" | "damaged");
                          }}
                        >
                          <option value="lost">遗失了</option>
                          <option value="damaged">损坏了</option>
                        </select>
                      </label>
                    )}
                  </div>
                  <label>
                    {action === "show" || action === "use"
                      ? "行动说明（可选）"
                      : "守密人填写的原因"}
                    <textarea
                      aria-label="背包操作原因"
                      rows={2}
                      maxLength={500}
                      required={action === "add" || action === "remove"}
                      value={reason}
                      onChange={(e) => {
                        edited();
                        setReason(e.target.value);
                      }}
                      placeholder={
                        action === "add"
                          ? "例如：调查旧宅时找到的补给"
                          : action === "remove"
                            ? "例如：逃离时遗失，或被腐蚀液毁坏"
                            : "描述如何展示或使用这件物品"
                      }
                    />
                  </label>
                  {occupiedConflict && (
                    <p className="abyss-error">
                      此槽已有物品，只能追加同名、同外观的物品；其他物品请放入空槽。
                    </p>
                  )}
                  <button className="abyss-primary" disabled={busy || !valid}>
                    {busy
                      ? "正在记录…"
                      : {
                          show: "向调查记录展示",
                          use: "确认使用并公告",
                          add: "交付物品并公告",
                          remove: lossKind === "lost" ? "登记遗失并公告" : "登记损坏并公告",
                        }[action]}
                  </button>
                </form>
              </>
            ) : (
              <p className="abyss-muted">
                {active ? "这里暂时没有物品。" : "调查已经结束，物品不能再使用或改动。"}
              </p>
            )}
          </section>
        )}
      </fieldset>
      <CocError error={error} />
      {error && (
        <div className="abyss-actions">
          {attempt.current && (
            <button
              type="button"
              disabled={busy}
              onClick={() => attempt.current && void sendAttempt(attempt.current)}
            >
              重试上次操作
            </button>
          )}
          <button type="button" disabled={busy} onClick={() => void reload()}>
            读取最新背包
          </button>
        </div>
      )}
      {notice && (
        <p className="abyss-success" role="status">
          {notice}
        </p>
      )}
      <details className="abyss-room-pack-weapons">
        <summary>
          <Swords size={17} />
          武器装备 · {current.weapons.filter(Boolean).length} / 6
        </summary>
        <div>
          {current.weapons.map(
            (weapon, index) =>
              weapon && (
                <article key={index}>
                  <b>
                    {weapon.name}
                    {weapon.customized && <span className="abyss-tag">自定义属性</span>}
                  </b>
                  <span>
                    {weapon.skill} · {weapon.success === null ? "待匹配技能" : weapon.success + "%"}
                  </span>
                  <small>
                    伤害 {weapon.damageFormula} · 射程 {weapon.range} · 每轮 {weapon.attacks} 次 ·
                    装弹量 {weapon.ammo}
                  </small>
                </article>
              ),
          )}
        </div>
      </details>
    </CocModal>
  );
}
