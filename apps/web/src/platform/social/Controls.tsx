import { useState } from "react";
import { UserPlus } from "lucide-react";
import { dateTime, isCurrentSession, sessionGeneration } from "../../api";
import { dismiss, invite, roomCode, socialAction, useSocialEnabled, type Room } from "./api";
import { Confirm, CopyCode, errorText, Panel, roomLabel, usePanel, type PanelState } from "./Panel";

function RoomCode({ room, panel }: { room: Room; panel: PanelState }) {
  // The server only returns plaintext on rotation. Never persist it or put it in navigation state.
  const [issued, setIssued] = useState<Awaited<ReturnType<typeof roomCode>>>();
  const expiry = room.expiresAt;
  const code =
    issued?.expiresAt &&
    Date.parse(issued.expiresAt) > Date.now() &&
    (panel.loadError || issued.expiresAt === expiry)
      ? issued.code
      : undefined;
  function change(action: "rotate" | "close") {
    void panel.run(
      () => roomCode(room.id, action),
      action === "close" ? "已关闭邀请码。" : "已生成邀请码，请在关闭前复制。",
      setIssued,
    );
  }
  return (
    <div className="soc-card soc-code">
      <strong>房间邀请码</strong>
      <p>拿到码的人都可申请。默认 24 小时内可多人使用，固定团建议只邀请好友。</p>
      {code && <CopyCode key={code} room code={code} />}
      {expiry || code ? (
        <>
          <small>
            有效至 {dateTime(code ? issued?.expiresAt : expiry)} ·{" "}
            {code ? "仅本次显示" : "已开启，遗失请换码"}
          </small>
          <div className="soc-row">
            <Confirm
              label="更换邀请码"
              detail="旧码及其预览将立即失效，不影响定向邀请或已有报名。"
              onConfirm={() => change("rotate")}
            />
            <Confirm
              label="关闭邀请码"
              detail="旧码及其预览将立即失效，不影响定向邀请或已有报名。"
              onConfirm={() => change("close")}
            />
          </div>
        </>
      ) : (
        <button className="soc-primary" type="button" onClick={() => change("rotate")}>
          生成邀请码
        </button>
      )}
    </div>
  );
}

function HostPanel({
  tableId,
  onClose,
  later,
}: {
  tableId: string;
  onClose: () => void;
  later: boolean;
}) {
  const panel = usePanel(onClose);
  const { state } = panel;
  const room = state?.hosting.find((r) => r.id === tableId);
  const sent = state?.sent.filter((item) => item.room.id === tableId) ?? [];
  return (
    <Panel panel={panel} title="邀请好友" onClose={onClose} later={later}>
      {state &&
        (room ? (
          <div className="soc-list">
            <strong>{roomLabel(room)}</strong>
            {room.visibility === "unlisted" && <RoomCode room={room} panel={panel} />}
            <h3>邀请好友</h3>
            <p>邀请只发给指定好友，不预留席位。好友需按规则报名。</p>
            {!state.friends.length && <p>暂无好友，请先在「好友与邀请」中添加。</p>}
            {state.friends.map((person) => {
              const pending = sent.find((item) => item.to.id === person.id);
              return (
                <article key={person.id} className="soc-card">
                  <div className="soc-row">
                    <strong>
                      <bdi>{person.displayName}</bdi>
                    </strong>
                    {pending ? (
                      <button
                        type="button"
                        onClick={() => void panel.run(() => dismiss(pending.id), "已撤回邀请。")}
                      >
                        撤回邀请
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="soc-primary"
                        onClick={() =>
                          void panel.run(() => invite(tableId, person.id), "已发送邀请。")
                        }
                      >
                        发送邀请
                      </button>
                    )}
                  </div>
                  {pending && <small>已邀请 · 截止 {dateTime(pending.expiresAt)}</small>}
                </article>
              );
            })}
          </div>
        ) : (
          <p>当前没有可管理的招募，只有正在招募的主持可发出邀请。</p>
        ))}
    </Panel>
  );
}

export function InviteControls({
  tableId,
  defaultOpen = false,
  onClose,
}: {
  tableId: string;
  defaultOpen?: boolean;
  onClose?: () => void;
}) {
  const enabled = useSocialEnabled();
  const [open, setOpen] = useState<"new" | "manage" | null>(defaultOpen ? "new" : null);
  const [session] = useState(sessionGeneration);
  if (!enabled) return null;
  return (
    <>
      <button
        type="button"
        className="p-btn small soc-trigger"
        aria-haspopup="dialog"
        onClick={(e) => {
          e.stopPropagation();
          setOpen("manage");
        }}
      >
        <UserPlus size={16} />
        邀请好友
      </button>
      {open && (
        <HostPanel
          key={tableId}
          tableId={tableId}
          later={open === "new"}
          onClose={() => {
            setOpen(null);
            if (isCurrentSession(session)) onClose?.();
          }}
        />
      )}
    </>
  );
}

export function AddFriend({ tableId, userId }: { tableId: string; userId: string }) {
  const enabled = useSocialEnabled();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  if (!enabled) return null;
  async function request() {
    if (busy) return;
    const session = sessionGeneration();
    setBusy(true);
    setMessage("");
    try {
      await socialAction({ action: "requestSeat", userId, tableId });
      if (isCurrentSession(session)) setMessage("已发送好友申请。");
    } catch (error) {
      if (isCurrentSession(session)) setMessage(errorText(error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <button
        type="button"
        className="p-btn small soc-trigger"
        disabled={busy}
        onClick={(e) => {
          e.stopPropagation();
          void request();
        }}
      >
        加好友
      </button>
      {message && (
        <small role="status" className="soc-seat-status">
          {message}
        </small>
      )}
    </>
  );
}
