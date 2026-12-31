import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../../Auth";
import { isCurrentSession, post } from "../../api";
import { InvestigatorPicker } from "../../coc7/History";
import {
  joinFailure,
  joinRequest,
  type JoinIntent,
  type PendingCopy,
} from "../../coc7/joinRequest";
import { usePlatform } from "../PlatformProvider";
import type { Preview } from "./api";
import "../../coc7/styles/invitation.css";

export default function CocPreview({ data, onClose }: { data: Preview; onClose: () => void }) {
  const { user, sessionGen } = useAuth();
  const navigate = useNavigate();
  const canCopy = !!usePlatform()
    .moduleById("coc7")
    ?.capabilities.includes("coc7.copy-enrollment-v1");
  const pending = useRef<PendingCopy>(null);
  const submitting = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { room, admission, pointBuy, pointCap, recommendation } = data;
  // Closing the outer dialog while the request is in flight must not redirect a later view.
  useEffect(
    () => () => {
      submitting.current = false;
    },
    [],
  );
  if (!user || !admission || typeof pointBuy !== "boolean" || (pointBuy && !pointCap))
    return <p role="alert">无法核对报名条件，请重新查看邀请。</p>;

  async function join(body: JoinIntent) {
    if (submitting.current || !isCurrentSession(sessionGen) || (body.copy && !canCopy)) return;
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      const id = encodeURIComponent(room.id);
      await post(`/coc7/scenarios/${id}/join`, joinRequest(body, pending, admission));
      if (!submitting.current || !isCurrentSession(sessionGen)) return;
      onClose();
      navigate(`/coc/scenarios/${id}`);
    } catch (cause) {
      if (submitting.current && isCurrentSession(sessionGen)) setError(joinFailure(cause, pending));
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return (
    <div className="soc-list coc-invitation">
      {recommendation && <p style={{ whiteSpace: "pre-wrap" }}>人物建议：{recommendation}</p>}
      <h3>选择调查员 · 报名后由守密人审核</h3>
      <InvestigatorPicker
        scenario={{
          id: room.id,
          visibility: room.visibility,
          private: data.private,
          pointBuy,
          pointCap: pointCap ?? null,
          admission,
        }}
        canCopy={canCopy}
        busy={busy}
        error={error}
        submit={(body) => void join(body)}
      />
    </div>
  );
}
