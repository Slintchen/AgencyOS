import type { ReactNode } from "react";
import { AgencyIcon } from "./AgencyIcon";

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <AgencyIcon name="briefcase" size={46} />
      <h3>{title}</h3>
      {children && <p>{children}</p>}
    </div>
  );
}
