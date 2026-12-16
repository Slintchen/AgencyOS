import { useEffect, useRef, useState } from "react";
import { isCurrentSession, sessionGeneration } from "../../api";
import {
  downloadDiceConnector,
  getTableDiceBot,
  importDiceBot,
  listDiceBots,
  revokeDiceBot,
  selectTableDiceBot,
  type DiceBot,
  type DiceConnectionPackage,
} from "./api";
import type { GenericTable } from "../types";

export function DiceBridgePanel({
  table,
  userId,
  gm,
  onSelection,
}: {
  table: GenericTable;
  userId: string;
  gm: boolean;
  onSelection: (id: string | null) => void;
}) {
  const [bots, setBots] = useState<DiceBot[]>([]);
  const [selected, setSelected] = useState<DiceBot | null>(null);
  const [scope, setScope] = useState<"personal" | "global">("personal");
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const epoch = useRef(0);
  const host = table.access.host;
  const spectator = !host && !table.access.member;
  useEffect(() => {
    const request = ++epoch.current;
    const generation = sessionGeneration();
    setBusy(true);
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
        if (!spectator) {
          const list = await listDiceBots();
          if (valid()) setBots(list);
        }
        if (valid()) setError("");
      } catch (cause) {
        if (valid()) setError((cause as Error).message);
      } finally {
        if (valid()) setBusy(false);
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
  }, [table.id, userId, spectator, onSelection]);

  async function action(run: () => Promise<string>) {
    const request = epoch.current;
    const generation = sessionGeneration();
    const current = () => epoch.current === request && isCurrentSession(generation);
    setBusy(true);
    setError("");
    setStatus("");
    try {
      const message = await run();
      const [list, selection] = await Promise.all([listDiceBots(), getTableDiceBot(table.id)]);
      if (!current()) return;
      setBots(list);
      setSelected(selection.bot);
      onSelection(selection.bot ? table.id : null);
      setStatus(message);
    } catch (cause) {
      if (current()) setError(cause instanceof Error ? cause.message : "骰娘操作失败。");
    } finally {
      if (current()) setBusy(false);
    }
  }
  async function importFile(file: File) {
    await action(async () => {
      if (file.size > 8192) throw new Error("连接包限 8 KB JSON 文件。");
      const connection = JSON.parse(await file.text()) as DiceConnectionPackage;
      await importDiceBot(connection, scope);
      return "连接包已导入。团长可在下方选用骰娘。";
    });
  }
  return (
    <details className="p-card" style={{ marginBottom: 14 }}>
      <summary>
        外部骰娘（只读聊天桥）
        {selected
          ? ` · ${selected.name} · ${selected.mode === "onebot" ? "OneBot v11" : "独立版"}`
          : " · 未启用"}
      </summary>
      <p className="p-muted">
        全桌、场景和阵营的回复留在原频道。只识别以半角 <code>/</code>、<code>.</code> 或{" "}
        <code>{"\\"}</code> 开头的指令，例如 <code>.ra 50 代码不出bug</code>
        。句中指令不会转发。暗骰指令在频道内可见，私回仅发给自己。用 /内置 r d6 调用内置骰，/bot .r
        d6 私聊骰娘。
      </p>
      {!spectator && (
        <>
          <div className="p-actions">
            <button
              type="button"
              className="p-btn small"
              disabled={busy}
              onClick={() => void action(async () => "连接状态已刷新。")}
            >
              刷新状态
            </button>
            <button
              type="button"
              className="p-btn small"
              disabled={busy}
              onClick={() =>
                void action(async () => {
                  await downloadDiceConnector();
                  return "独立版使用 init，已有骰娘使用 init-onebot。请在命令后填写本站地址，再导入生成的 connection.json。";
                })
              }
            >
              下载连接器
            </button>
            {gm && (
              <select
                aria-label="导入范围"
                value={scope}
                disabled={busy}
                onChange={(e) => setScope(e.target.value as "personal" | "global")}
              >
                <option value="personal">个人骰娘</option>
                <option value="global">发布全局骰娘</option>
              </select>
            )}
            <label className="p-btn small">
              导入连接包
              <input
                type="file"
                accept=".json,application/json"
                disabled={busy}
                style={{ display: "none" }}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (file) void importFile(file);
                }}
              />
            </label>
          </div>
          {host && (
            <label>
              本桌使用的骰娘
              <select
                aria-label="本桌使用的骰娘"
                value={selected?.id ?? ""}
                disabled={busy || table.status === "ended"}
                onChange={(e) => {
                  const id = e.target.value || null;
                  void action(async () => {
                    await selectTableDiceBot(table.id, id);
                    return "本桌骰娘设置已保存。";
                  });
                }}
              >
                <option value="">平台内置掷骰</option>
                {bots
                  .filter((b) => b.scope === "global" || b.ownerId === userId)
                  .map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name} · {b.mode === "onebot" ? "OneBot v11" : "独立版"} ·{" "}
                      {b.scope === "global" ? "全局" : "个人"}
                    </option>
                  ))}
              </select>
            </label>
          )}
          {bots.map((bot) => (
            <div
              key={bot.id}
              style={{ display: "flex", alignItems: "center", gap: 12, marginTop: 10 }}
            >
              <div style={{ flex: 1 }}>
                <strong>{bot.name}</strong>
                <div className="p-muted">
                  {bot.scope === "global" ? "全局骰娘" : "个人骰娘，仅限上传者主持的桌"}
                  {" · "}
                  {bot.lastSeenAt
                    ? `最近连接 ${new Date(bot.lastSeenAt).toLocaleString()}`
                    : "等待连接器上线"}
                </div>
              </div>
              {(bot.ownerId === userId || gm) && (
                <button
                  type="button"
                  className="p-btn small"
                  disabled={busy}
                  onClick={() =>
                    void action(async () => {
                      await revokeDiceBot(bot.id);
                      return "连接已撤销。";
                    })
                  }
                >
                  撤销
                </button>
              )}
            </div>
          ))}
        </>
      )}
      {error && (
        <div className="p-alert error" role="alert">
          {error}
        </div>
      )}
      {status && (
        <div className="p-alert info" role="status">
          {status}
        </div>
      )}
    </details>
  );
}
