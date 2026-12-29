import { useCallback, useEffect, useRef, useState } from "react";
import { isCurrentSession, sessionGeneration } from "../../api";
import {
  getDiceSheetStatus,
  getTableDiceBot,
  requestDiceSheetSync,
  setTableDiceBot,
  type DiceBot,
  type DiceSheetStatus,
} from "./api";
import { BotPicker, builtin, type BotChoice } from "../dice-bots/BotPicker";
import { modeName, connectionStatus } from "../dice-bots/useDiceBots";

const statusText = {
  off: "未开启外部同步",
  missing: "没有可同步的在席角色卡或数值",
  pending: "待同步 · 下一条骰娘指令前处理",
  synced: "已同步",
  unsupported: "当前连接器不支持自动同步",
  failed: "同步失败，请检查连接器后重试",
};

// Each room mounts a new panel when the table, login or access changes. Only the binding is
// needed on entry; personal sheet state and the host's bot list are loaded on demand.
export function DiceBridgePanel({
  tableId,
  coc = false,
  manage = false,
  onSelection,
}: {
  tableId: string;
  coc?: boolean;
  manage?: boolean;
  onSelection: (id: string | null) => void;
}) {
  const [selected, setSelected] = useState<DiceBot | null>();
  const [sheet, setSheet] = useState<DiceSheetStatus>();
  const [choice, choose] = useState<BotChoice>();
  const [error, setError] = useState("");
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const epoch = useRef({ ticket: 0 });
  const load = useCallback(
    async (action: "init" | "refresh" | "sync" | { botId: string | null }) => {
      const ticket = ++epoch.current.ticket;
      const generation = sessionGeneration();
      const valid = () => ticket === epoch.current.ticket && isCurrentSession(generation);
      setError("");
      setBusy(true);
      try {
        if (action === "sync") {
          await requestDiceSheetSync(tableId);
          if (valid()) setSheet((previous) => previous && { ...previous, state: "pending" });
          return;
        }
        setSheet(undefined);
        const { bot } =
          typeof action === "object"
            ? await setTableDiceBot(tableId, action.botId)
            : await getTableDiceBot(tableId);
        if (!valid()) return;
        setSelected(bot);
        onSelection(bot ? tableId : null);
        choose(undefined);
        if (bot && action !== "init") {
          const next = await getDiceSheetStatus(tableId);
          if (valid()) setSheet(next);
        }
      } catch (cause) {
        if (valid()) setError((cause as Error).message);
      } finally {
        if (valid()) setBusy(false);
      }
    },
    [onSelection, tableId],
  );
  useEffect(() => {
    const requests = epoch.current;
    void load("init");
    return () => {
      requests.ticket++;
    };
  }, [load]);

  const canSync = sheet && ["synced", "pending", "failed"].includes(sheet.state);
  return (
    <details
      className="table-bot"
      onToggle={(event) => {
        const expanded = event.currentTarget.open;
        setOpen(expanded);
        if (expanded && (!busy || selected === undefined)) void load("refresh");
        if (!expanded) choose(undefined);
      }}
    >
      <summary>
        本桌骰娘 ·{" "}
        {selected
          ? `${selected.name} · ${selected.mode === "onebot" ? "仅外发指令" : "外发指令与检定值"}`
          : selected === null
            ? "未绑定"
            : error
              ? "读取失败"
              : "读取中…"}
        {manage && !selected && " · 设置"}
      </summary>
      {selected && (
        <small>
          {selected.scope === "global" ? "平台" : "个人"} · {modeName(selected)} ·{" "}
          {connectionStatus(selected)}
          {selected.description && ` · ${selected.description}`}
        </small>
      )}
      <div className="table-bot-actions">
        <span role="status">
          我的角色卡 ·{" "}
          {busy
            ? "处理中…"
            : sheet
              ? sheet.state === "unsupported" && selected?.mode === "standalone"
                ? "请联系主持更新独立版连接器"
                : statusText[sheet.state]
              : selected === null
                ? statusText.off
                : "状态未知"}
          {sheet && sheet.count > 0 && `（${sheet.count} 项）`}
        </span>
        <button
          type="button"
          className="p-btn small"
          disabled={busy}
          onClick={() => void load("refresh")}
        >
          刷新状态
        </button>
        {canSync && (
          <button
            type="button"
            className="p-btn small"
            disabled={busy}
            onClick={() => {
              if (
                window.confirm(
                  "下一条骰娘指令前重新同步我的整组检定值？这会覆盖骰娘中对应的手改值，不会修改平台角色卡。",
                )
              )
                void load("sync");
            }}
          >
            重新同步我的卡
          </button>
        )}
        {manage && selected !== undefined && !choice && (
          <button
            type="button"
            className="p-btn small"
            disabled={busy}
            onClick={() => choose(selected ? { source: selected.scope, id: selected.id } : builtin)}
          >
            {selected ? "切换或解绑骰娘" : "绑定骰娘"}
          </button>
        )}
      </div>
      {error && <div role="alert">操作未完成，请刷新核对：{error}</div>}
      <p className="table-bot-note">
        绑定后，以半角 /、. 或 \ 开头的指令会发给外部骰娘。支持同步时还会发送
        {coc
          ? "本人在席已审核调查员的基础属性、当前 HP、MP、SAN、幸运及技能值（含专业和自定义技能）"
          : "本人已保存卡片的公开数值、点数和资源当前值（含字段名）"}
        ，不含笔记、私有字段或玩家间私聊。外部服务可能留存数据。
      </p>
      {open && manage && choice && (
        <>
          <BotPicker choice={choice} choose={choose} disabled={busy} coc={coc} />
          <div className="table-bot-actions">
            <button
              type="button"
              className={coc ? "abyss-primary" : "p-btn small primary"}
              disabled={
                busy ||
                (choice.source !== "builtin" && !choice.id) ||
                choice.id === (selected?.id ?? "")
              }
              onClick={() => void load({ botId: choice.id || null })}
            >
              {choice.source === "builtin" ? "确认解绑" : "保存本桌骰娘"}
            </button>
            <button
              type="button"
              className="p-btn small"
              disabled={busy}
              onClick={() => choose(undefined)}
            >
              取消
            </button>
          </div>
        </>
      )}
      {selected && (
        <p className="table-bot-note">
          <code>.ra 侦察</code> 发到所选频道，暗骰指令也可见。用 <code>/bot .ra 侦察</code>{" "}
          私聊骰娘，桌内仅自己可见。
          {!coc && "用 /内置 r d6 可单次改用内置掷骰。"}
          {sheet &&
            canSync &&
            "自动同步只更新变动项；.st 手改不回写平台。换卡、增删检定字段或主动重同步会重新发送检定值。"}
        </p>
      )}
    </details>
  );
}
