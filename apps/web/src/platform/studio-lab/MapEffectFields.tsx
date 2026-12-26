import { useState, type FormEvent } from "react";
import {
  mapEffectIssue,
  mapEffectReferenceIssue,
  type MapEffect,
} from "../../../../../packages/studio-core/adaptations.js";
import { stepLabel, walkSteps } from "../tactical-map/events/tree";
import type { Step } from "../tactical-map/events/types";
import type { TacticalSetup } from "../tactical-map/setup";

type Condition = Extract<MapEffect, { kind: "status" }>["condition"];
const conditions: Record<Condition, string> = {
  normal: "正常",
  unconscious: "昏迷",
  dying: "濒死",
  dead: "死亡",
};

export function describe(effect: MapEffect) {
  switch (effect.kind) {
    case "sanity":
      return `理智检定 · ${effect.source}（成功：${effect.success}；失败：${effect.failure}）`;
    case "item":
      return `获得物品 · ${effect.name} × ${effect.quantity}`;
    case "status":
      return `调整状态 · ${conditions[effect.condition]}、${effect.major ? "重伤" : "无重伤"}`;
  }
}

export function stepName(step: Step) {
  const detail = step.kind === "presentation" ? `「${step.text.slice(0, 24)}」` : "";
  return `${stepLabel(step)}${detail} · ${step.id}`;
}

export function EffectFields({
  map,
  effect,
  save,
  cancel,
}: {
  map: TacticalSetup;
  effect?: MapEffect;
  save: (next: MapEffect) => void;
  cancel: () => void;
}) {
  const [eventId, setEvent] = useState(effect?.eventId ?? "");
  const [stepId, setStep] = useState(effect?.stepId ?? "");
  const [slotId, setSlot] = useState(effect?.slotId ?? "");
  const [kind, setKind] = useState<MapEffect["kind"]>(effect?.kind ?? "sanity");
  const [error, setError] = useState("");
  const event = map.events.find((item) => item.id === eventId);
  const steps = event ? walkSteps(event.steps) : [];
  const sanity = effect?.kind === "sanity" ? effect : undefined;
  const item = effect?.kind === "item" ? effect : undefined;
  const status = effect?.kind === "status" ? effect : undefined;

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    // A portal separates native forms but React still bubbles to the resource editor.
    e.stopPropagation();
    const form = new FormData(e.currentTarget);
    const text = (name: string) => String(form.get(name) ?? "").trim();
    const ref = {
      id: effect?.id ?? crypto.randomUUID(),
      eventId,
      stepId,
      ...(slotId && { slotId }),
    };
    let next: MapEffect;
    if (kind === "sanity") {
      next = {
        ...ref,
        kind,
        source: text("source"),
        success: text("success"),
        failure: text("failure"),
      };
    } else if (kind === "item") {
      next = { ...ref, kind, name: text("name"), quantity: Number(text("quantity")) };
    } else {
      next = {
        ...ref,
        kind,
        condition: text("condition") as Condition,
        major: text("major") === "yes",
      };
    }
    const issue = mapEffectIssue(next) ?? mapEffectReferenceIssue(next, map);
    if (issue) return setError(issue);
    save(next);
  }

  return (
    <form className="adapt-fields" onSubmit={submit} onInput={() => setError("")}>
      <label>
        触发事件
        <select
          required
          value={eventId}
          onChange={(e) => {
            setEvent(e.target.value);
            setStep("");
          }}
        >
          <option value="">选择实桌事件</option>
          {eventId && !event && (
            <option disabled value={eventId}>
              已失效 · {eventId}
            </option>
          )}
          {map.events.map((entry) => (
            <option key={entry.id} value={entry.id} disabled={!entry.steps.length}>
              {entry.title} · {entry.id}
            </option>
          ))}
        </select>
      </label>
      <label>
        完成步骤
        <select required disabled={!event} value={stepId} onChange={(e) => setStep(e.target.value)}>
          <option value="">选择步骤（含条件分支）</option>
          {stepId && !steps.some((s) => s.id === stepId) && (
            <option disabled value={stepId}>
              已失效 · {stepId}
            </option>
          )}
          {steps.map((step, i) => (
            <option key={step.id} value={step.id}>
              {i + 1}. {stepName(step)}
            </option>
          ))}
        </select>
      </label>
      <label>
        联动建议
        <select value={kind} onChange={(e) => setKind(e.target.value as MapEffect["kind"])}>
          <option value="sanity">理智检定</option>
          <option value="item">获得物品</option>
          <option value="status">调整状态</option>
        </select>
      </label>
      <label>
        建议对象
        <select value={slotId} onChange={(e) => setSlot(e.target.value)}>
          <option value="">可靠目击者</option>
          {slotId && !map.slots.some((s) => s.id === slotId) && (
            <option disabled value={slotId}>
              已失效 · {slotId}
            </option>
          )}
          {map.slots.map((slot) => (
            <option key={slot.id} value={slot.id}>
              {slot.name} · {slot.id}
              {kind === "sanity" && "（须目击）"}
            </option>
          ))}
        </select>
      </label>
      {event?.audience.kind === "host" && (!slotId || kind === "sanity") && (
        <p>此事件仅主持可见，没有玩家目击者。不会向全桌发出邀请。</p>
      )}
      {kind === "sanity" ? (
        <>
          <p>理智检定只面向目击者，指定角色位只能缩小范围。成败说明不自动掷骰或扣除理智。</p>
          <label>
            恐惧来源
            <textarea
              name="source"
              rows={1}
              required
              maxLength={120}
              defaultValue={sanity?.source}
            />
          </label>
          <label>
            成功说明
            <textarea
              name="success"
              rows={1}
              required
              maxLength={40}
              defaultValue={sanity?.success}
            />
          </label>
          <label>
            失败说明
            <textarea
              name="failure"
              rows={1}
              required
              maxLength={40}
              defaultValue={sanity?.failure}
            />
          </label>
        </>
      ) : kind === "item" ? (
        <>
          <label>
            物品名称
            <textarea name="name" rows={1} required maxLength={100} defaultValue={item?.name} />
          </label>
          <label>
            数量
            <input
              name="quantity"
              type="number"
              required
              min={1}
              max={99999}
              step={1}
              defaultValue={item?.quantity ?? 1}
            />
          </label>
        </>
      ) : (
        <>
          <label>
            意识状态
            <select name="condition" defaultValue={status?.condition ?? "normal"}>
              {Object.entries(conditions).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label>
            重伤标记
            <select name="major" defaultValue={status?.major ? "yes" : "no"}>
              <option value="no">无重伤</option>
              <option value="yes">重伤</option>
            </select>
          </label>
        </>
      )}
      {error && <p role="alert">{error}</p>}
      <div className="adapt-actions">
        <button type="button" className="outline" onClick={cancel}>
          取消
        </button>
        <button type="submit" className="primary">
          暂存联动
        </button>
      </div>
    </form>
  );
}
