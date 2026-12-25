import { useEffect, useRef, useState } from "react";
import { api, ApiError, isCurrentSession, sessionGeneration } from "../api";
import { useCoc } from "./shared";
import { mythosRequest, retryMythos } from "./mythos";
import { knownCosts } from "./mythosCost";
import { MythosCostFields } from "./MythosCostFields";

type Props = { scenarioId: string; session: ReturnType<typeof useMythosNpcSession> };
type Npc = { id: string; version: number; name: string; hp?: number; mp?: number; san?: number };
type Receipt = {
  npcId: string;
  version: number;
  hp: number;
  mp: number;
  san: number;
  sanLoss: number;
  effective: true;
};
type Request = ReturnType<typeof mythosRequest>;

/** Keep uncertain requests on the table panel, not in the disposable modal or browser storage. */
export function useMythosNpcSession(scenarioId: string, changed: () => void) {
  const path = `/coc7/scenarios/${scenarioId}/mythos/npc-cast`;
  const [id, select] = useState("");
  const [revision, reload] = useState(0);
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");
  const [receipt, setReceipt] = useState<Receipt>(),
    [pending, setPending] = useState<Request>();
  const [session] = useState(sessionGeneration);
  const sending = useRef(false),
    mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const live = () => mounted.current && isCurrentSession(session);

  async function send(request: Request) {
    if (!live() || request.path !== path || sending.current || (pending && pending !== request))
      return;
    sending.current = true;
    setBusy(true);
    setReceipt(undefined);
    setMessage("");
    try {
      const result = await api<Receipt>(request.path, { method: "POST", body: request.body });
      if (!live()) return;
      setReceipt(result);
      setPending(undefined);
    } catch (e) {
      if (!live()) return;
      setMessage((e as Error).message);
      setPending(!(e instanceof ApiError) || retryMythos(e.status) ? request : undefined);
      return;
    } finally {
      if (live()) {
        reload((v) => v + 1);
        sending.current = false;
        setBusy(false);
      }
    }
    if (live()) changed();
  }
  return {
    id,
    revision,
    busy,
    pending,
    receipt,
    message,
    select(next: string) {
      select(next);
      setReceipt(undefined);
      setMessage("");
    },
    submit(npcId: string, fields: Record<string, unknown>) {
      if (busy || pending || !live()) return;
      select(npcId);
      void send(mythosRequest(path, { ...fields, npcId }));
    },
    retry() {
      if (pending) void send(pending);
    },
  };
}

export function MythosNpcCast({ scenarioId, session }: Props) {
  return (
    <details>
      <summary>NPC 临时施法{session.pending && " · 待核对"}</summary>
      <NpcFields
        key={`${scenarioId}:${session.revision}`}
        scenarioId={scenarioId}
        session={session}
      />
    </details>
  );
}

function NpcFields({ scenarioId, session }: Props) {
  const { data, error, refused, refresh } = useCoc<Npc[]>(`/scenarios/${scenarioId}/npcs`);
  const { id, busy, pending, message, receipt } = session;
  const npc = id ? data?.find((n) => n.id === id) : data?.[0];
  return (
    <div className="mythos-cost">
      <small>NPC、怪物免首次检定，无需登记法术。</small>
      {(message || error) && <p role="alert">{message || error}</p>}
      {error && (
        <button type="button" disabled={busy} onClick={() => void refresh()}>
          刷新 NPC 记录
        </button>
      )}
      {pending && !refused && (
        <button type="button" disabled={busy} onClick={session.retry}>
          按原操作号重试 · 不重复扣费
        </button>
      )}
      {!refused && data && data.length === 0 && <p>尚无 NPC，请先建档。</p>}
      {!refused && !!data?.length && (
        <fieldset disabled={busy || !!pending}>
          <label>
            选择 NPC
            <select value={npc?.id ?? ""} onChange={(e) => session.select(e.target.value)}>
              {!npc && <option value="">请重新选择</option>}
              {data.map((n) => (
                <option value={n.id} key={n.id}>
                  {n.name}
                </option>
              ))}
            </select>
          </label>
          {npc && receipt?.npcId === npc.id && (
            <p role="status">
              法术生效，SAN 实损 {receipt.sanLoss}。结算后 HP {receipt.hp} · MP {receipt.mp} · SAN{" "}
              {receipt.san}
            </p>
          )}
          {npc &&
            (npc.hp === undefined || npc.mp === undefined || npc.san === undefined ? (
              <small>请先在 NPC 档案补齐 HP、MP 和 SAN。</small>
            ) : (
              <MythosCostFields
                key={`${npc.id}:${npc.version}`}
                current={{ hp: npc.hp, mp: npc.mp, san: npc.san }}
                initial={knownCosts()}
                label="确认 NPC 施法"
                pay={({ mpSpend, hpCost, sanCost }, checks) =>
                  session.submit(npc.id, {
                    version: npc.version,
                    mpSpend,
                    hpCost,
                    sanCost,
                    ...checks,
                  })
                }
              />
            ))}
        </fieldset>
      )}
    </div>
  );
}
