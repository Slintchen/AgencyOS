import { useEffect, useRef, useState } from "react";
import { isCurrentSession, sessionGeneration } from "../../api";
import { getTableDiceBot, type DiceBot } from "./api";
import { modeName, connectionStatus } from "../dice-bots/useDiceBots";
import type { GenericTable } from "../types";

export function DiceBridgePanel({
  table,
  userId,
  onSelection,
}: {
  table: GenericTable;
  userId: string;
  onSelection: (id: string | null) => void;
}) {
  const [selected, setSelected] = useState<DiceBot | null>();
  const [error, setError] = useState("");
  const epoch = useRef(0);
  useEffect(() => {
    if (table.status === "ended") return;
    const request = ++epoch.current;
    const generation = sessionGeneration();

    let version = 0;
    const refresh = async () => {
      const ticket = ++version;
      const valid = () =>
        epoch.current === request && isCurrentSession(generation) && version === ticket;
      try {
        const selection = await getTableDiceBot(table.id);
        if (!valid()) return;
        setSelected(selection.bot);
        onSelection(selection.bot ? table.id : null);
        if (valid()) setError("");
      } catch (cause) {
        if (valid()) setError((cause as Error).message);
      }
    };
    void refresh();
    const timer = window.setInterval(() => {
      if (!document.hidden) void refresh();
    }, 15000);
    return () => {
      epoch.current = request + 1;
      window.clearInterval(timer);
    };
  }, [table.id, table.status, userId, onSelection]);

  if (table.status === "ended") return null;
  if (error)
    return (
      <div className="p-alert error" role="alert">
        无法读取掷骰方式：{error}
      </div>
    );
  if (!selected) return null;
  return (
    <details
      style={{
        padding: "8px 14px",
        borderBottom: "1px solid var(--p-line)",
        overflowWrap: "anywhere",
      }}
    >
      <summary style={{ cursor: "pointer" }}>
        本桌骰娘 · {selected.name} · {selected.scope === "global" ? "平台" : "个人"} ·{" "}
        {modeName(selected)}
      </summary>
      <small>
        {connectionStatus(selected)}
        {selected.description && ` · ${selected.description}`}
      </small>
      <p className="p-muted">
        只转发以半角 /、. 或 \ 开头的指令。暗骰指令在频道内可见，私回仅自己可见。用 /内置 r d6
        调用内置掷骰，/bot .r d6 私聊骰娘。
      </p>
    </details>
  );
}
