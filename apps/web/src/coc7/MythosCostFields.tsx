import { useState } from "react";
import {
  castPreview,
  confirmed,
  type Confirmations,
  type Costs,
  type Resources,
} from "./mythosCost";

export function Amount({
  label,
  value,
  max = 99,
  change,
}: {
  label: string;
  value: number;
  max?: number;
  change: (amount: number) => void;
}) {
  return (
    <label>
      {label}
      <input
        type="number"
        min={0}
        max={max}
        step={1}
        inputMode="numeric"
        required
        value={Number.isNaN(value) ? "" : value}
        onChange={(e) => change(e.target.valueAsNumber)}
      />
    </label>
  );
}

export function SanCost({ value, change }: { value: string; change: (cost: string) => void }) {
  return (
    <label>
      SAN 代价
      <input
        required
        value={value}
        placeholder="0 或 1D6"
        onChange={(e) => change(e.target.value)}
      />
    </label>
  );
}

type Plan = NonNullable<ReturnType<typeof castPreview>>;
type Approval = { plan: Plan; submit: (checks: Confirmations) => void; label: string };
function ApprovalFields({ plan, submit, label }: Approval) {
  const [checks, setChecks] = useState<Confirmations>({});
  function check(key: keyof Confirmations, text: string) {
    return (
      <label className="mythos-approval">
        <input
          type="checkbox"
          checked={checks[key] ?? false}
          onChange={(e) => setChecks({ ...checks, [key]: e.target.checked })}
        />
        {text}
      </label>
    );
  }
  return (
    <>
      {plan.overflow > 0 && check("confirmOverflow", `确认透支 ${plan.overflow} HP 补足 MP`)}
      {plan.needsZero && check("confirmZero", "确认 HP 降至零，后果由 KP 裁定")}
      {plan.needsPow && check("confirmPow", `确认永久献祭，POW 降至 ${plan.pow}`)}
      <button
        type="button"
        className="abyss-primary"
        disabled={!confirmed(plan, checks)}
        onClick={() => submit(checks)}
      >
        {label}
      </button>
    </>
  );
}

type Props = {
  current: Resources;
  initial: Costs;
  label: string;
  pay?: (cost: Costs, checks: Confirmations) => void;
};

/** The caller keys this editor by card version, entry and action. Confirmations also bind to the quote. */
export function MythosCostFields({ current, initial, label, pay }: Props) {
  const [cost, setCost] = useState(initial);
  const plan = castPreview(current, cost);
  return (
    <>
      {pay && (
        <div className="mythos-numbers">
          <Amount
            label="投入 MP"
            value={cost.mpSpend}
            max={999}
            change={(mpSpend) => setCost({ ...cost, mpSpend })}
          />
          <Amount
            label="额外 HP"
            value={cost.hpCost}
            max={999}
            change={(hpCost) => setCost({ ...cost, hpCost })}
          />
          {current.pow !== undefined && (
            <Amount
              label="永久 POW"
              value={cost.powCost}
              change={(powCost) => setCost({ ...cost, powCost })}
            />
          )}
          <SanCost value={cost.sanCost} change={(sanCost) => setCost({ ...cost, sanCost })} />
        </div>
      )}
      {!plan ? (
        <small role="alert">请填入范围内的非负整数，SAN 可填 0–999 或 1D6、2D4+1 等骰式。</small>
      ) : plan.overHp ? (
        <small role="alert">
          透支 {plan.overflow} HP 加额外 {cost.hpCost} HP 超过余额 {current.hp}
          ，请修改金额或另行手裁。
        </small>
      ) : plan.insufficientPow ? (
        <small role="alert">永久献祭后至少需保留 1 点 POW，当前 POW {current.pow}。</small>
      ) : (
        <>
          <div className="mythos-quote" aria-live="polite">
            <span>
              投入 {cost.mpSpend} MP · MP {current.mp} → {plan.mp}
            </span>
            <span>
              HP {current.hp} → {plan.hp}（额外 {cost.hpCost}，透支 {plan.overflow}）
            </span>
            {plan.needsPow && (
              <strong>
                永久 POW {current.pow} → {plan.pow} · MP 上限 {plan.mpMax}
              </strong>
            )}
            <span>{plan.san}</span>
          </div>
          {pay && (
            <ApprovalFields
              key={JSON.stringify(cost)}
              label={label}
              plan={plan}
              submit={(checks) => pay({ ...cost, sanCost: cost.sanCost.trim() }, checks)}
            />
          )}
        </>
      )}
    </>
  );
}
