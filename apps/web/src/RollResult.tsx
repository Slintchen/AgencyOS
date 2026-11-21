import { useEffect, useId, useState } from "react";
import type { CSSProperties } from "react";
import { Dices } from "lucide-react";
import { CubeRollIntro, cubeRollDuration, DiceRails } from "./CubeRollIntro";
import { diceSectors as sectors } from "./dice-layout";
import { DiceNumberFlash, diceAdjustmentDuration, diceColorDuration } from "./DiceNumberFlash";
import "./roll-result.css";
import { useTerminology } from "./Terminology";

export const qualityNames: Record<string, string> = {
  attentiveness: "缜密",
  duplicity: "欺瞒",
  dynamism: "活力",
  empathy: "共情",
  initiative: "主动",
  persistence: "坚持",
  presence: "气质",
  professionalism: "专业",
  subtlety: "低调",
};
export const purposeNames: Record<string, string> = {
  ability: "异常能力",
  ask_the_agency: "现实改写请求",
  direct_conflict: "直接冲突",
};

type Roll = {
  dice: number[];
  adjustedDice?: number[];
  adjustments?: { dieIndex: number; from: number; to: 3; chaosDelta: number }[];
  purpose: string;
  quality: string | null;
  label: string;
  abilityId?: string;
  abilityName?: string;
  extraThrees?: number;
  abilityExtraCondition?: string;
  abilityExtraEffect?: string;
  success: boolean;
  triscendence: boolean;
  threes: number;
  effectiveThrees: number;
  chaos: number;
  burnout: number;
};

export type RollAnimation = { faces: number[]; introAt?: number; seed?: number; before?: Roll };
const rollDuration = diceAdjustmentDuration;
export const settleDuration = diceColorDuration;

function useDiceClock(animation?: RollAnimation) {
  const [, renderAt] = useState(0);
  const now = window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ? Infinity
    : performance.now();
  const deadlines = animation?.faces.map((start) => start + rollDuration) ?? [];
  const introEnd = (animation?.introAt ?? -Infinity) + cubeRollDuration;
  const deadline = Math.min(
    ...[...deadlines, introEnd, introEnd + settleDuration].filter((end) => end > now),
  );
  useEffect(() => {
    if (!Number.isFinite(deadline)) return;
    const timer = window.setTimeout(
      () => renderAt(performance.now()),
      Math.max(0, Math.ceil(deadline - performance.now()) + 1),
    );
    return () => window.clearTimeout(timer);
  }, [deadline]);
  return now;
}

function DiceFacet({
  sector,
  face,
  paint,
  tone,
  settleAt,
}: {
  sector: (typeof sectors)[number];
  face: number;
  paint: string;
  tone: "neutral" | "success" | "failure";
  settleAt?: number;
}) {
  const { points, x, y } = sector;
  const animationAt = settleAt;
  const [delay] = useState(() => (animationAt === undefined ? 0 : animationAt - performance.now()));
  const style =
    animationAt === undefined
      ? undefined
      : ({
          "--dice-delay": `${delay}ms`,
          "--dice-duration": `${settleDuration}ms`,
        } as CSSProperties);
  return (
    <g className="dice-facet" style={style} aria-hidden="true">
      <polygon
        className="dice-tile"
        points={points}
        fill={`url(#${paint}-${tone === "success" ? "green" : tone === "failure" ? "yellow" : "silver"})`}
      />
      {settleAt !== undefined && (
        <polygon className="dice-blank" points={points} fill={`url(#${paint}-silver)`} />
      )}
      {(tone === "neutral" || settleAt !== undefined) && (
        <text className="dice-number" x={x} y={y} textAnchor="middle" dominantBaseline="central">
          {face}
        </text>
      )}
    </g>
  );
}

export function RollResult({
  roll,
  animation,
  qaRemaining = 0,
  unlimitedQa = false,
  onAdjust,
}: {
  roll: Roll;
  animation?: RollAnimation;
  qaRemaining?: number;
  unlimitedQa?: boolean;
  onAdjust?: (dieIndex: number) => Promise<void>;
}) {
  const { label: termLabel } = useTerminology();
  const paint = useId();
  const now = useDiceClock(animation);
  const [adjusting, setAdjusting] = useState(false);
  const [error, setError] = useState("");
  const introAt = animation?.introAt;
  const introEnd = (introAt ?? -Infinity) + cubeRollDuration;
  const introducing = introEnd > now;
  const settling = !introducing && introEnd + settleDuration > now;
  const presentedRoll = settling && animation?.before ? animation.before : roll;
  const dice = presentedRoll.adjustedDice ?? presentedRoll.dice;
  const animating =
    introducing || (animation?.faces.some((start) => start + rollDuration > now) ?? false);
  const canAdjust =
    !!onAdjust && (unlimitedQa || qaRemaining > 0) && !animating && !settling && !adjusting;
  const quality = roll.quality ? qualityNames[roll.quality] : purposeNames[roll.purpose];
  const directConflict = roll.purpose === "direct_conflict";
  const hasFailures = dice.some((face) => face !== 3);
  async function adjust(index: number) {
    if (!onAdjust || !canAdjust || dice[index] === 3) return;
    setAdjusting(true);
    setError("");
    try {
      await onAdjust(index);
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setAdjusting(false);
    }
  }
  return (
    <div
      className={`roll-result dice-card ${roll.triscendence && !introducing ? "triscendence" : ""}`}
    >
      <div className="roll-telemetry" aria-hidden="true">
        <span>AGENCY / FIELD SYSTEM</span>
        <span>6D4 · RESONANCE</span>
      </div>
      <div className="roll-label">
        <Dices size={17} />
        <b>
          {roll.abilityName
            ? termLabel(roll.abilityName, "ability.")
            : roll.label || purposeNames[roll.purpose]}
        </b>
        <small>{quality}</small>
      </div>
      {roll.abilityName && <p className="roll-action">{roll.label}</p>}
      <svg
        className="dice-hexagon"
        viewBox="-145 -145 290 290"
        role={canAdjust && hasFailures ? "group" : "img"}
        aria-label={
          introducing
            ? "立方体切割掷骰中"
            : animating
              ? "骰面闪现中"
              : `骰面（从右上格顺时针）：${dice.join("、")}`
        }
      >
        <defs>
          <clipPath id={`${paint}-frame`}>
            <rect x="-145" y="-145" width="290" height="290" />
          </clipPath>
          <linearGradient id={`${paint}-green`} x2=".84" y2="1">
            <stop stopColor="#87e8b4" />
            <stop offset=".45" stopColor="#48b78b" />
            <stop offset="1" stopColor="#22705e" />
          </linearGradient>
          <linearGradient id={`${paint}-yellow`} x2=".84" y2="1">
            <stop stopColor="#f4df91" />
            <stop offset=".45" stopColor="#d8b852" />
            <stop offset="1" stopColor="#a57935" />
          </linearGradient>
          <linearGradient id={`${paint}-silver`} x2=".84" y2="1">
            <stop stopColor="#33494a" />
            <stop offset=".45" stopColor="#1b2c33" />
            <stop offset="1" stopColor="#111c24" />
          </linearGradient>
        </defs>
        <g className="dice-instrument" aria-hidden="true">
          <circle r="132" strokeDasharray="1 9" />
          <path d="M-114 -65.82A132 132 0 0 1 -66 -114.32 M66 114.32A132 132 0 0 0 114 65.82" />
          <path
            className="dice-frame-corners"
            d="M-137 -116V-137H-116 M116 -137H137V-116 M137 116V137H116 M-116 137H-137V116"
          />
          <path className="dice-axis-ticks" d="M-139 0H-128 M128 0H139 M-4 -133H4 M-4 133H4" />
        </g>
        {introducing && introAt !== undefined ? (
          <CubeRollIntro
            start={introAt}
            seed={animation?.seed ?? 0}
            dice={roll.dice}
            paint={paint}
            success={(animation?.before ?? roll).success}
          />
        ) : (
          <>
            {sectors.map((sector, index) => {
              const face = dice[index];
              const start = animation?.faces[index];
              const moving = !settling && start !== undefined && start + rollDuration > now;
              const tone = !presentedRoll.success ? "failure" : face === 3 ? "success" : "neutral";
              const settleAt = settling && tone !== "neutral" ? introEnd : undefined;
              const interactive = canAdjust && face !== 3;
              const label = interactive
                ? `第 ${index + 1} 枚骰，${unlimitedQa ? "使用演示 QA" : `花费 1 点${quality} QA`} 改为 3`
                : undefined;
              return (
                <g
                  key={index}
                  className={`dice-face ${tone}${moving ? " rolling" : settleAt !== undefined ? " settling" : ""}`}
                  role={interactive ? "button" : undefined}
                  tabIndex={interactive ? 0 : undefined}
                  aria-label={label}
                  onClick={interactive ? () => void adjust(index) : undefined}
                  onKeyDown={
                    interactive
                      ? (event) => {
                          if (event.key === "Enter" || event.key === " ") {
                            event.preventDefault();
                            void adjust(index);
                          }
                        }
                      : undefined
                  }
                >
                  {!moving && (
                    <DiceFacet
                      key={settleAt ?? "settled"}
                      sector={sector}
                      face={face}
                      paint={paint}
                      tone={tone}
                      settleAt={settleAt}
                    />
                  )}
                </g>
              );
            })}
            {sectors.map((sector, index) => {
              const start = animation?.faces[index];
              if (settling || start === undefined || start + rollDuration <= now) return null;
              return (
                <DiceNumberFlash
                  key={`${index}-${start}`}
                  sector={sector}
                  start={start}
                  paint={paint}
                  face={dice[index]}
                  index={index}
                  seed={(animation?.seed ?? 0) + Math.round(start)}
                  tone={
                    !presentedRoll.success ? "failure" : dice[index] === 3 ? "success" : "neutral"
                  }
                />
              );
            })}
            <DiceRails paint={paint} />
          </>
        )}
      </svg>
      <div className="roll-conclusion" aria-live="polite">
        {animating ? (
          <b className="roll-status scanning">骰面扫描中…</b>
        ) : (
          <>
            <b
              className={`roll-status ${roll.triscendence ? "ascended" : directConflict ? "counted" : roll.success ? "success" : "failure"}`}
            >
              {directConflict
                ? `${roll.threes} 个 3`
                : roll.triscendence
                  ? "三重升华"
                  : roll.success
                    ? "成功"
                    : "失败"}
            </b>
            <span>有效 3：{roll.effectiveThrees}</span>
            <span>混沌 +{roll.chaos}</span>
            {roll.burnout > 0 && <span>力竭 {roll.burnout}</span>}
          </>
        )}
      </div>
      {roll.purpose === "ability" && !animating && (
        <section className="roll-extra" aria-label="异常能力额外效果" aria-live="polite">
          <div className="roll-extra-heading">
            <b>额外的 3</b>
            <span>
              <strong>{Math.max(0, roll.effectiveThrees - 1)}</strong> 个
            </span>
          </div>
          <p className="roll-extra-rule">
            首个有效 3 用于基础成功；额外效果按该能力的条件触发，由您与总经理确认。
          </p>
          {roll.abilityExtraCondition && <h4>{roll.abilityExtraCondition}</h4>}
          <p className="roll-extra-effect">
            {roll.abilityExtraEffect || "本次记录未登记额外效果，请查阅能力档案。"}
          </p>
        </section>
      )}
      {!!roll.adjustments?.length && (
        <p className={animating ? "roll-pending-detail" : undefined}>
          {roll.adjustments
            .map(
              (edit) =>
                `第 ${edit.dieIndex + 1} 骰 ${edit.from}→3（混沌 ${edit.chaosDelta >= 0 ? "+" : ""}${edit.chaosDelta}）`,
            )
            .join(" · ")}
        </p>
      )}
      {onAdjust && hasFailures && (
        <p className={`roll-qa-hint ${animating ? "roll-pending-detail" : ""}`}>
          {adjusting
            ? "正在提交改骰…"
            : unlimitedQa
              ? "演示 QA 不限次数。选择一枚非 3 的骰子可改为 3。"
              : qaRemaining > 0
                ? `选择一枚非 3 的骰子，花费 1 点${quality} QA 改为 3。剩余 ${qaRemaining} 点。`
                : `${quality} QA 已用尽。`}
        </p>
      )}
      {error && (
        <p role="alert" className="roll-qa-error">
          {error}
        </p>
      )}
      <p className={animating ? "roll-pending-detail" : undefined}>
        {directConflict
          ? "请将本次的 3 加入个人累计值，累计至少 6 且严格领先者获胜。"
          : roll.triscendence
            ? "天然恰好三个 3。请按规则选择三重升华收益。"
            : roll.burnout > 0
              ? "力竭扣除的骰子不计入有效 3。"
              : "原始骰面与 QA 调整均已存档。"}
      </p>
    </div>
  );
}
