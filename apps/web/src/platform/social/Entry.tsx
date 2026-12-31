import { lazy, Suspense, useEffect, useState } from "react";
import { Users } from "lucide-react";
import { useAuth } from "../../Auth";
import { socialState, subscribeSocial, useSocialEnabled } from "./api";

const Center = lazy(() => import("./Center"));
export function SocialEntry({ mobile = false }: { mobile?: boolean }) {
  const { sessionGen } = useAuth();
  return <SessionEntry key={sessionGen} mobile={mobile} />;
}
function SessionEntry({ mobile }: { mobile: boolean }) {
  const enabled = useSocialEnabled();
  const [count, setCount] = useState(0);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!enabled || open) return;
    let request = 0;
    let timer: number | undefined;
    const refresh = () => {
      const current = ++request;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        void socialState()
          .then((s) => {
            if (request !== current) return;
            const update = () => {
              const now = Date.now();
              const valid = s.received.map((i) => Date.parse(i.expiresAt)).filter((t) => t > now);
              setCount(s.incoming.length + valid.length);
              if (valid.length) timer = window.setTimeout(update, Math.min(...valid) - now);
            };
            update();
          })
          .catch(() => {
            if (request === current) setCount(0);
          });
      }, 100);
    };
    const release = subscribeSocial(refresh);
    refresh();
    return () => {
      request++;
      window.clearTimeout(timer);
      release();
    };
  }, [enabled, open]);
  if (!enabled) return null;
  return (
    <>
      <button type="button" className={mobile ? "mob-link" : "p-btn"} onClick={() => setOpen(true)}>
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
