import { Children, useRef } from "react";
import type { ReactNode, SyntheticEvent } from "react";
import { Dices, History, LockKeyhole } from "lucide-react";
import "./diceScreen.css";

export type DiceScreenProps = {
  locked: boolean;
  busy?: boolean;
  /** The room's free-roll form or buttons opening its own rule dialogs. */
  children: ReactNode;
  /** Only visible roll cards, newest first. Never cache them across rooms or seats. */
  results: ReactNode;
  more?: ReactNode;
  hint?: string;
};

export default function DiceScreen({
  locked,
  busy = false,
  children,
  results,
  more,
  hint,
}: DiceScreenProps) {
  const lastAction = useRef({ open: -Infinity, submit: -Infinity });
  const disabled = locked || busy;
  const cards = Children.toArray(results);

  function guard(event: SyntheticEvent, action?: "open" | "submit") {
    const now = performance.now();
    if (disabled || (action && now - lastAction.current[action] < 500)) {
      event.preventDefault();
      event.stopPropagation();
    } else if (action) {
      lastAction.current[action] = now;
    }
  }

  return (
    <section className="companion-dice" aria-label="骰盘" data-locked={locked}>
      <div className="companion-dice-panel">
        <div className="companion-dice-heading">
          <Dices size={19} aria-hidden="true" />
          <strong>掷骰</strong>
          <span role="status">
            {locked ? (
              <>
                <LockKeyhole size={14} aria-hidden="true" /> 只读
              </>
            ) : busy ? (
              "掷骰中…"
            ) : null}
          </span>
        </div>
        {hint && <p className="companion-dice-note">{hint}</p>}
        <fieldset
          aria-label="掷骰操作"
          className="companion-dice-controls"
          disabled={disabled}
          onSubmitCapture={(event) => guard(event, "submit")}
          onClickCapture={(event) => {
            // A form gets one guard at submit (including Enter), not one per preset click.
            const button = event.target instanceof Element && event.target.closest("button");
            // Leave dialog close buttons alone, including React portals.
            guard(
              event,
              button && button.parentElement === event.currentTarget ? "open" : undefined,
            );
          }}
        >
          {children}
        </fieldset>
      </div>
      <section className="companion-dice-results" aria-label="掷骰记录">
        <div className="companion-dice-heading">
          <History size={17} aria-hidden="true" />
          <strong>掷骰记录</strong>
          <span>{cards.length} 条可见</span>
        </div>
        <div className="companion-dice-log" role="log" aria-label="可见掷骰结果">
          {cards.length ? cards : <p className="companion-dice-note">暂无可见的掷骰记录。</p>}
        </div>
        {more}
      </section>
    </section>
  );
}
