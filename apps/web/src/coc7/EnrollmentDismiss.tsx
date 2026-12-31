import { useState } from "react";
import { isCurrentSession, post } from "../api";
import { useAuth } from "../Auth";
import { CocError, CocModal } from "./shared";
import type { Scenario } from "./types";

export type DismissTarget = { participant: Scenario["participants"][number]; version: number };

export function EnrollmentDismiss({
  scenario,
  target,
  close,
  saved,
  refresh,
}: {
  scenario: Scenario;
  target: DismissTarget;
  close: () => void;
  saved: (updated: Scenario) => void;
  refresh: () => void;
}) {
  const { user, sessionGen } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { participant, version } = target;
  const { userId, characterId, characterName, displayName } = participant;
  const current = scenario.participants.find((p) => p.userId === userId);
  const stale =
    scenario.version !== version ||
    current?.characterId !== characterId ||
    current.characterName !== characterName ||
    current.displayName !== displayName ||
    current.currentCardVersion !== participant.currentCardVersion;
  if (scenario.status !== "recruiting" || scenario.keeperId !== user?.id) return null;
  async function dismiss() {
    if (busy || stale || !isCurrentSession(sessionGen)) return;
    setBusy(true);
    setError("");
    try {
      const updated = await post<Scenario>(`/coc7/scenarios/${scenario.id}/dismiss`, {
        version,
        userId,
        characterId,
      });
      if (isCurrentSession(sessionGen)) saved(updated);
    } catch (e) {
      if (isCurrentSession(sessionGen)) {
        setError((e as Error).message);
        refresh();
        setBusy(false);
      }
    }
  }
  return (
    <CocModal
      title="清退报名"
      close={() => {
        if (!busy) close();
      }}
    >
      <div className="abyss-enrollment-confirm">
        <h3>《{scenario.title}》</h3>
        <p>
          确认清退玩家 <strong>{displayName}</strong> 的调查员 <strong>「{characterName}」</strong>
          （档案 {characterId.slice(0, 6).toUpperCase()}）？
        </p>
        <p>这会取消本次报名和审核，立即释放一个席位供其他玩家报名。不会删除角色卡或影响其他桌。</p>
        {scenario.visibility === "unlisted" && (
          <p>旧邀请码也会失效；如需补人，请重新生成并分享。</p>
        )}
        <CocError error={stale && !busy ? "报名信息已更新，请返回名单重新核对。" : error} />
        <div className="abyss-actions">
          <button disabled={busy} onClick={close}>
            {stale ? "返回名单" : "取消"}
          </button>
          <button className="abyss-danger" disabled={busy || stale} onClick={() => void dismiss()}>
            {busy ? "正在清退…" : "确认清退并释放席位"}
          </button>
        </div>
      </div>
    </CocModal>
  );
}
