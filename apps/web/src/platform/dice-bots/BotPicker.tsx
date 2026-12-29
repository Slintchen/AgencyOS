import { RefreshCw } from "lucide-react";
import { connectionStatus, modeName, useDiceBots } from "./useDiceBots";
import "./bots.css";
export type BotChoice = { source: "builtin" | "personal" | "global"; id: string };
export const builtin: BotChoice = { source: "builtin", id: "" };
const sources = [
  ["builtin", "内置掷骰"],
  ["personal", "我的骰娘"],
  ["global", "平台骰娘"],
] as const;
export function BotPicker({
  choice,
  choose,
  disabled,
  coc = false,
}: {
  choice: BotChoice;
  choose: (v: BotChoice) => void;
  disabled: boolean;
  coc?: boolean;
}) {
  const { bots, error, loading, refresh } = useDiceBots();
  const { source, id } = choice;
  const available = bots.filter((b) => b.scope === source);
  const selected = available.find((b) => b.id === id);
  return (
    <div className="p-field bot-picker">
      <span>掷骰方式</span>
      <div role="group" aria-label="掷骰方式" className="bot-sources">
        {sources.map(([key, label]) => (
          <button
            type="button"
            key={key}
            className={"p-btn small" + (key === source ? " primary" : "")}
            aria-pressed={key === source}
            disabled={disabled}
            onClick={() => {
              if (key !== source) choose({ source: key, id: "" });
            }}
          >
            {coc && key === "builtin" ? "不绑定" : label}
          </button>
        ))}
      </div>
      {source !== "builtin" && (
        <>
          <div className="bot-select-row">
            <select
              required
              disabled={disabled}
              value={selected?.id ?? ""}
              aria-label="选择骰娘"
              className="p-select"
              onChange={(e) => choose({ source, id: e.target.value })}
            >
              <option value="">
                {loading
                  ? "正在加载…"
                  : available.length
                    ? "请选择骰娘"
                    : source === "global"
                      ? "暂无平台骰娘"
                      : "暂无个人骰娘"}
              </option>
              {available.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name} · {modeName(b)}
                </option>
              ))}
            </select>
            <button
              className="p-btn small"
              type="button"
              aria-label="刷新可选骰娘"
              title="刷新可选骰娘"
              disabled={disabled || loading}
              onClick={() => {
                void refresh();
              }}
            >
              <RefreshCw size={16} />
            </button>
          </div>
          {error && (
            <div role="alert" className="p-alert error">
              {error}
            </div>
          )}
          {!error && !loading && !available.length && (
            <small>
              {source === "personal"
                ? "请先在模块大厅的「我的骰娘」导入连接包，再刷新列表。"
                : "请联系平台 GM 添加平台级骰娘，或选择其他方式。"}
            </small>
          )}
          {selected && (
            <small>
              {connectionStatus(selected)}
              {selected.description && ` · ${selected.description}`}
            </small>
          )}
          {!loading && id && !selected && <small role="alert">所选连接不可用，请重新选择。</small>}
          {!coc && (
            <small>
              仅转发以 /、. 或 \ 开头的指令。外部骰娘需要连接器在线。用 /内置 r d100
              可单次改用内置掷骰。支持同步的连接器还会收到发令者卡上的公开数值、点数和资源当前值。
            </small>
          )}
        </>
      )}
    </div>
  );
}
