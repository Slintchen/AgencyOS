import { useState } from "react";
import type { Controls } from "./Controls";
import { Interrupt, StrategyOrders } from "./NpcOrders";
import { Rewards } from "./Rewards";
import { SummonOrders } from "./SummonOrders";

type Props = Controls & {
  tableId: string;
  moduleId: string;
  edition: string;
  refresh: () => Promise<void>;
};

export function AdvancedPanel({
  snapshot,
  send,
  busy,
  refresh,
  edition,
  tableId,
  moduleId,
}: Props) {
  const [reading, setReading] = useState(false);
  const [error, setError] = useState("");
  const data = snapshot.advanced;
  if (!data) return null;
  const { summons, legendary, strategy, difficulty } = data;
  const battle = !!snapshot.current;
  if (!difficulty && !(battle && (summons || legendary || strategy))) return null;
  const expired = summons?.active.some((row) => row.expired);
  const blocked = snapshot.rulingPending
    ? "主持裁定写入待核对，请先在裁定面板核对记录。"
    : snapshot.board && snapshot.boardVersion == null
      ? "缺少沙盘版本，请重读。"
      : "";
  async function reread() {
    setReading(true);
    setError("");
    try {
      await refresh();
    } catch {
      setError("重读失败，请检查连接后重试。");
    } finally {
      setReading(false);
    }
  }
  const controls: Controls = {
    snapshot,
    busy: busy || reading || !!blocked || !!error,
    send: async (command) => {
      // The shared encounter hook reports the server message and re-reads failed writes.
      setError("");
      try {
        if (await send(command)) return true;
      } catch {
        await reread();
      }
      setError("未收到成功确认，请重读并核对最新记录后再操作。请勿重复结算。");
      return false;
    },
  };
  return (
    <details key={JSON.stringify([moduleId, tableId, edition])}>
      <summary>高级指挥 · 仅主持{expired && " · 召唤待处理"}</summary>
      <div className="enc-stack">
        <div className="enc-line">
          <button type="button" className="p-btn small" disabled={busy || reading} onClick={reread}>
            {reading ? "正在重读…" : "重读战况"}
          </button>
          <small>
            {edition} · {battle ? `第 ${snapshot.round} 轮` : "自由探索"} · 战况版本{" "}
            {snapshot.version}
          </small>
        </div>
        {blocked && <p role="alert">{blocked}</p>}
        {error && <p role="alert">{error}</p>}
        <fieldset className="enc-stack" disabled={controls.busy} aria-label="高级指挥">
          {battle && summons && <SummonOrders {...controls} data={summons} />}
          {battle && legendary && <Interrupt {...controls} data={legendary} />}
          {battle && strategy && <StrategyOrders {...controls} data={strategy} />}
          {difficulty && <Rewards {...controls} data={difficulty} />}
        </fieldset>
      </div>
    </details>
  );
}
