import { lazy, Suspense, useEffect, useState, useSyncExternalStore } from "react";
import { Users } from "lucide-react";
import { useAuth } from "../../Auth";
import { socialState, subscribeSocial, useSocialEnabled } from "./api";
import { badgeCount, subscribeBadge } from "./badge";

const Center = lazy(() => import("./Center"));
export function SocialEntry({ mobile = false }: { mobile?: boolean }) {
  const { sessionGen } = useAuth();
  return <SessionEntry key={sessionGen} mobile={mobile} />;
}
function SessionEntry({ mobile }: { mobile: boolean }) {
  const enabled = useSocialEnabled();
  const count = useSyncExternalStore(subscribeBadge, badgeCount, badgeCount);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!enabled || open) return;
    return subscribeSocial(() => {
      // A failed read says nothing about pending requests. Expiry runs independently.
      void socialState().catch(() => {});
    });
  }, [enabled, open]);
  if (!enabled) return null;
  return (
    <>
      <button
        type="button"
        className={mobile ? "mob-link" : "p-btn"}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <Users size={17} aria-hidden="true" />
        好友与邀请
        {count > 0 && (
          <strong
            style={{ background: "#a03e24", color: "white", padding: "0 6px", borderRadius: 12 }}
          >
            {count}
          </strong>
        )}
      </button>
      {open && (
        <Suspense fallback={<span role="status">正在打开…</span>}>
          <Center onClose={() => setOpen(false)} />
        </Suspense>
      )}
    </>
  );
}
