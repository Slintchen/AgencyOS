import { useEffect, useRef, useState, type CSSProperties } from "react";
import "./sidebar-profile.css";

export function SidebarSignature({ signature }: { signature: string }) {
  if (!signature) return null;
  return <SignatureLine key={signature} signature={signature} />;
}

function SignatureLine({ signature }: { signature: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const measureRef = useRef<HTMLSpanElement>(null);
  const [overflow, setOverflow] = useState(0);

  useEffect(() => {
    const line = ref.current!;
    const text = measureRef.current!;
    const observer = new ResizeObserver(() => {
      setOverflow(Math.max(0, Math.ceil(text.getBoundingClientRect().width - line.clientWidth)));
    });
    observer.observe(line);
    observer.observe(text);
    return () => observer.disconnect();
  }, []);

  return (
    <span
      className="sidebar-signature"
      title={signature}
      ref={ref}
      data-overflow={overflow > 0 ? "true" : undefined}
      style={{ "--signature-shift": `${-overflow}px` } as CSSProperties}
    >
      {signature}
      <span ref={measureRef} className="sidebar-signature-measure" aria-hidden="true">
        {signature}
      </span>
    </span>
  );
}

export function SidebarAccountId({ id, player }: { id: string; player: boolean }) {
  const label = `${player ? "玩家" : "账号"} ID：${id}`;
  return (
    <span className="sidebar-account-id" title={label}>
      {label}
    </span>
  );
}
