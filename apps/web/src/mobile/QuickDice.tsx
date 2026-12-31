import { useEffect, useState } from "react";
import { Star } from "lucide-react";
import { changeBook, diceExpression, readBook } from "./DiceBook";
import "./dice30.css";

type Props = {
  scope: string;
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
  custom?: boolean;
  /** For checks, labels are resolved from the current card, never from storage. */
  choices?: { value: string; label: string }[];
};

export function QuickDice(props: Props) {
  return <Tray key={props.scope} {...props} />;
}

function Tray({ scope, value, onChange, disabled, custom, choices }: Props) {
  const [book, setBook] = useState(() => readBook(scope));
  const [warning, setWarning] = useState("");
  useEffect(() => {
    function refresh() {
      setBook(readBook(scope));
    }
    window.addEventListener("agency:roll", refresh);
    window.addEventListener("storage", refresh);
    return () => {
      window.removeEventListener("agency:roll", refresh);
      window.removeEventListener("storage", refresh);
    };
  }, [scope]);

  const labels = choices && new Map(choices.map((choice) => [choice.value, choice.label]));
  const label = (id: string) => (labels ? labels.get(id) : diceExpression(id, custom));
  const current = labels ? (labels.has(value) ? value : "") : diceExpression(value, custom);
  const starred = book.favorites.includes(current);
  const common = choices
    ? choices.slice(0, 6)
    : (custom ? [3, 4, 6, 8, 10, 12, 20, 100] : [4, 6, 8, 10, 12, 20, 100]).map((n) => ({
        label: `D${n}`,
        value: `${custom ? Number(value.split("d")[0]) || 1 : 1}d${n}`,
      }));
  function row(title: string, entries: { value: string; label?: string }[]) {
    if (!entries.some((item) => item.label)) return null;
    return (
      <div className="qd-row" role="group" aria-label={title}>
        <small>{title}</small>
        {entries.map((item) =>
          item.label ? (
            <button
              type="button"
              key={item.value}
              aria-pressed={current === item.value}
              disabled={disabled}
              onClick={() => onChange(item.value)}
            >
              {item.label}
            </button>
          ) : null,
        )}
      </div>
    );
  }
  const entry = (id: string) => ({ value: id, label: label(id) });
  return (
    <section className="qd-tray span-2" aria-label={choices ? "快捷检定" : "快捷骰式"}>
      <div className="qd-head">
        <strong>{choices ? "快捷检定" : "快捷骰盘"}</strong>
        <button
          type="button"
          aria-pressed={starred}
          disabled={disabled || !current || !scope}
          onClick={() => {
            if (!changeBook(scope, "favorites", current, (id) => !!label(id))) {
              setWarning("收藏未保存，请检查本机存储或取消已有收藏（最多 8 条）。");
              return;
            }
            setBook(readBook(scope));
            setWarning("");
          }}
        >
          <Star size={15} fill={starred ? "currentColor" : "none"} aria-hidden="true" />
          {starred ? "取消收藏" : "收藏当前"}
        </button>
      </div>
      {row("常用", common)}
      {row("收藏", book.favorites.map(entry))}
      {row("最近指令", book.recent.map(entry))}
      {warning && <small role="alert">{warning}</small>}
    </section>
  );
}
