import { useState } from "react";
import { HeartPulse } from "lucide-react";
import { ApiError, post } from "../api";
import { CocError, CocModal, useCoc } from "./shared";
import type { Card, CombatStatus } from "./types";

export const conditionNames = {
  normal: "正常",
  unconscious: "昏迷",
  dying: "濒死",
  dead: "死亡",
};

type Npc = {
  id: string;
  version: number;
  name: string;
  hp?: number;
  hpMax?: number;
  combatStatus?: CombatStatus;
};
type Target = Npc & { kind: "investigator" | "npc" };
type Ruling = CombatStatus &
  Pick<Target, "id" | "kind" | "version"> & {
    operationId: string;
    reason: string;
  };
const keyOf = (t: Pick<Target, "kind" | "id">) => `${t.kind}:${t.id}`;
const statusOf = (t: Target): CombatStatus =>
  t.combatStatus ?? { condition: "normal", major: false };

type Props = {
  scenarioId: string;
  characters: Card[];
  refresh: () => void;
  saved: (npc: boolean) => void;
};

/** Only mounted for the current room's keeper. Keep an unanswered request across modal closes. */
export function Recovery(props: Props) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState<Ruling | null>(null);
  return (
    <>
      <button
        type="button"
        className="abyss-rules-button"
        onClick={() => {
          props.refresh();
          setOpen(true);
        }}
      >
        <HeartPulse size={18} />
        战后恢复裁定{pending && " · 待确认"}
      </button>
      {open && (
        <RecoveryDialog
          {...props}
          pending={pending}
          setPending={setPending}
          close={() => setOpen(false)}
        />
      )}
    </>
  );
}

function RecoveryDialog({
  scenarioId,
  characters,
  refresh,
  saved,
  pending,
  setPending,
  close,
}: Props & {
  pending: Ruling | null;
  setPending: (ruling: Ruling | null) => void;
  close: () => void;
}) {
  const npcs = useCoc<Npc[]>(`/scenarios/${scenarioId}/npcs`);
  const [target, setTarget] = useState<Target | null>(null);
  const [status, setStatus] = useState<CombatStatus>({ condition: "normal", major: false });
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const targets: Target[] = [
    ...characters.map((c) => ({
      kind: "investigator" as const,
      id: c.id,
      version: c.version,
      name: c.profile.name,
      hp: c.resources.hp,
      hpMax: c.derived.hpMax,
      combatStatus: c.combatStatus,
    })),
    ...(npcs.data ?? []).map((n) => ({ ...n, kind: "npc" as const })),
  ];
  // Never attach a newer version from a push refresh to a ruling made against an older sheet.
  const latest = target && targets.find((t) => keyOf(t) === keyOf(target));
  const stale = target && latest?.version !== target.version;
  const original = target && statusOf(target);
  const changed =
    original && (original.condition !== status.condition || original.major !== status.major);
  function choose(t: Target | null) {
    setTarget(t);
    if (t) setStatus(statusOf(t));
    setReason("");
    setError("");
  }
  async function send(body: Ruling) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await post<{ changed: true }>(`/coc7/scenarios/${scenarioId}/recovery`, body);
      setPending(null);
      saved(body.kind === "npc");
      close();
    } catch (e) {
      setError((e as Error).message);
      if (e instanceof ApiError && e.status >= 400 && e.status < 500) {
        setPending(null);
        refresh();
        void npcs.refresh();
      } else setPending(body);
    } finally {
      setBusy(false);
    }
  }
  return (
    <CocModal title="战后恢复裁定" close={() => !busy && close()}>
      <CocError error={error} />
      {npcs.refused ? (
        <CocError error={npcs.error} />
      ) : pending ? (
        <div className="abyss-operation-pending">
          <p>结果尚未确认，请核对记录。重试将使用原操作编号和原裁定。</p>
          <p className="abyss-prose">
            {targets.find((t) => keyOf(t) === keyOf(pending))?.name ?? "原裁定对象"} ·{" "}
            {conditionNames[pending.condition]} · {pending.major ? "重伤" : "无重伤"}：
            {pending.reason}
          </p>
          <div className="abyss-actions">
            <button type="button" disabled={busy} onClick={() => void send(pending)}>
              按原请求重试
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                if (window.confirm("已核对记录？清除待确认项不会撤销已经生效的裁定。")) {
                  setPending(null);
                  choose(null);
                  refresh();
                  void npcs.refresh();
                }
              }}
            >
              已核对，清除待确认项
            </button>
          </div>
        </div>
      ) : (
        <form
          className="abyss-form abyss-recovery"
          onSubmit={(e) => {
            e.preventDefault();
            if (!target || stale || !changed || !reason.trim()) return;
            const { kind, id, version } = target;
            void send({
              operationId: crypto.randomUUID(),
              kind,
              id,
              version,
              ...status,
              reason: reason.trim(),
            });
          }}
        >
          <p className="abyss-muted">请在战斗结束后裁定。意识与重伤可分别调整，不会改变 HP。</p>
          {npcs.error && <CocError error={`NPC 读取失败：${npcs.error}`} />}
          <label>
            裁定对象
            <select
              value={target ? keyOf(target) : ""}
              disabled={busy}
              onChange={(e) => choose(targets.find((t) => keyOf(t) === e.target.value) ?? null)}
            >
              <option value="">请选择调查员或 NPC</option>
              {!npcs.data && !npcs.error && <option disabled>正在读取 NPC…</option>}
              {targets.map((t) => (
                <option key={keyOf(t)} value={keyOf(t)}>
                  {t.kind === "npc" ? "NPC" : "调查员"} · {t.name} ·{" "}
                  {conditionNames[statusOf(t).condition]}
                  {statusOf(t).major && " · 重伤"}
                </option>
              ))}
            </select>
          </label>
          {target && original && (
            <>
              <p className="abyss-recovery-current">
                当前：HP {target.hp ?? "未填写"}
                {target.hpMax !== undefined && `/${target.hpMax}`} ·{" "}
                {conditionNames[original.condition]} · {original.major ? "重伤" : "无重伤"}
              </p>
              {stale && !busy && (
                <div className="abyss-conflict" role="alert">
                  资料已变化，请重新核对后裁定。
                  <button type="button" onClick={() => choose(latest ?? null)}>
                    读取最新资料
                  </button>
                </div>
              )}
              <label>
                意识状态
                <select
                  disabled={busy}
                  value={status.condition}
                  onChange={(e) =>
                    setStatus({ ...status, condition: e.target.value as CombatStatus["condition"] })
                  }
                >
                  {Object.entries(conditionNames).map(([value, name]) => (
                    <option key={value} value={value}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="abyss-check">
                <input
                  type="checkbox"
                  checked={status.major}
                  disabled={busy}
                  onChange={(e) => setStatus({ ...status, major: e.target.checked })}
                />
                重伤标记（取消勾选即解除）
              </label>
              <label>
                裁定原因（必填）
                <textarea
                  required
                  maxLength={500}
                  rows={2}
                  disabled={busy}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                />
                <small>
                  {target.kind === "npc"
                    ? "NPC 裁定和原因记入守密人记录，不向玩家公开。"
                    : "裁定和原因将发到调查员所在场景；无场景时全桌可见。"}
                </small>
              </label>
              <button
                className="abyss-primary"
                disabled={busy || !!stale || !changed || !reason.trim()}
              >
                {busy ? "正在记录…" : "确认裁定"}
              </button>
            </>
          )}
        </form>
      )}
    </CocModal>
  );
}
