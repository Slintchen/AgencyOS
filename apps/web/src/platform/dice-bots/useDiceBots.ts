import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "../../Auth";
import { isCurrentSession, sessionGeneration } from "../../api";
import { listDiceBots, type DiceBot } from "../troupe/api";

export const modeName = (b: DiceBot) => (b.mode === "onebot" ? "OneBot v11" : "Dice! 独立版");
export const connectionStatus = (b: DiceBot) =>
  b.lastSeenAt ? `最近连接 ${new Date(b.lastSeenAt).toLocaleString("zh-CN")}` : "等待连接器上线";
export function useDiceBots() {
  const { user, sessionGen } = useAuth();
  const [bots, set] = useState<DiceBot[]>([]);
  const [error, fail] = useState("");
  const [loading, wait] = useState(true);
  const ticket = useRef(0);
  const refresh = useCallback(async () => {
    const n = ++ticket.current;
    const gen = sessionGeneration();
    const current = () => ticket.current === n && isCurrentSession(gen);
    wait(true);
    fail("");
    try {
      const list = await listDiceBots();
      if (current()) set(list.filter((b) => b.scope === "global" || b.ownerId === user?.id));
    } catch (e) {
      if (current()) {
        set([]);
        fail(e instanceof Error ? e.message : "无法读取骰娘列表。");
      }
    } finally {
      if (current()) wait(false);
    }
  }, [user?.id]);
  useEffect(() => {
    void refresh();
    return () => {
      ticket.current++;
    };
  }, [refresh, sessionGen]);
  return { bots, error, loading, refresh };
}
