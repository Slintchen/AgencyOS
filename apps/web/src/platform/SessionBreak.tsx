import { useId, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { isCurrentSession } from "../api";
import type { RecentRoomKind } from "./recent-room";
import { readRoomNote, rememberRoom } from "./useRememberRoom";
import "./session-break.css";

type Props = {
  kind: RecentRoomKind;
  id: string;
  title: string;
  userId: string;
  sessionGen: number;
  className: string;
  busy?: boolean;
  unsent?: boolean;
};

/** Mount only inside a live host view. This is a bookmark, never a table command. */
export function SessionBreak(props: Props) {
  return <HostBookmark key={`${props.sessionGen}:${props.kind}:${props.id}`} {...props} />;
}

function HostBookmark({ kind, id, title, userId, sessionGen, className, busy, unsent }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useId();
  const navigate = useNavigate();
  const read = () => readRoomNote(userId, kind, id);
  const [saved, setSaved] = useState(() => !!read());
  const [note, edit] = useState("");
  const [error, fail] = useState(false);
  function save(exit: boolean) {
    if (!isCurrentSession(sessionGen) || busy) return;
    try {
      rememberRoom(userId, kind, id, note);
    } catch {
      fail(true);
      return;
    }
    setSaved(!!note.trim());
    dialog.current?.close();
    if (exit) navigate("/workspace");
  }
  return (
    <>
      <button
        type="button"
        className={className}
        disabled={busy}
        onClick={() => {
          edit(read());
          fail(false);
          dialog.current?.showModal();
        }}
      >
        {saved ? "续团提示 · 今晚先停" : "今晚先停"}
      </button>
      <dialog
        ref={dialog}
        aria-labelledby={heading}
        className="session-break"
        onClose={() => edit("")}
      >
        <h2 id={heading}>今晚先停，不结团</h2>
        <p>
          <strong>
            {kind === "coc7" ? "守密人" : kind === "ta" ? "外勤主持" : "本桌主持人"} · {title}
          </strong>
          （桌号尾号 {id.slice(-6)}）
        </p>
        <p>
          只让你返回大厅。其他人仍可操作，计时和演出不会自动暂停。请先保存正在编辑的内容，并等本桌操作完成。
        </p>
        <p>下次用同一账号在模块大厅点「继续上次跑团」，或从列表进入原桌。不要重新开桌。</p>
        <label>
          续团提示（选填，最多 400 字）
          <textarea
            rows={3}
            maxLength={400}
            value={note}
            onChange={(e) => edit(e.target.value)}
            placeholder="例如：打开旧信后，从钟楼接着讲。"
          />
        </label>
        <p>
          仅存于本机浏览器，不发到桌上。清空后保存可删除；进入另一桌会替换。公用设备请勿记录秘密。
        </p>
        {unsent && <p role="alert">还有未发送的消息，离开可能丢失。请先发送或复制。</p>}
        {error && <p role="alert">浏览器未能保存。请复制提示，记下原桌后手动返回大厅。</p>}
        <div>
          <button type="button" onClick={() => dialog.current?.close()}>
            取消
          </button>
          <button type="button" disabled={busy} onClick={() => save(false)}>
            保存并留桌
          </button>
          <button type="button" disabled={busy || unsent} onClick={() => save(true)}>
            记住原桌，返回大厅
          </button>
        </div>
      </dialog>
    </>
  );
}
