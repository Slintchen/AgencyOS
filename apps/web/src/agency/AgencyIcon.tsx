import type { CSSProperties } from "react";

/**
 * Icons from the Triangle Agency licensed asset pack. © Haunted Table, LLC; not covered by
 * this repository's GPL licence (see SOFTWARE_LICENSE.md). Use them in the Triangle Agency
 * module only: nothing shared with CoC7 (ui.tsx, Auth.tsx, api.ts) may import this folder.
 */
const files = import.meta.glob<string>(["./assets/*.svg", "!./assets/agency-compatible.svg"], {
  eager: true,
  query: "?url&no-inline",
  import: "default",
});

export type AgencyIconName =
  | "agent-alert"
  | "agent-anomaly"
  | "agent-question"
  | "briefcase"
  | "burnout"
  | "chaos"
  | "commendation"
  | "demerit"
  | "dossier"
  | "escape"
  | "failure"
  | "lock"
  | "loose-ends"
  | "manual"
  | "minor-anomaly"
  | "mvp"
  | "outcome"
  | "participant"
  | "playwall"
  | "probation"
  | "qa"
  | "ripple-gun"
  | "success"
  | "wait";

export function AgencyIcon({ name, size = 22 }: { name: AgencyIconName; size?: number }) {
  return (
    <span
      className="agency-icon"
      aria-hidden="true"
      style={
        {
          width: size,
          height: size,
          "--icon": `url("${files[`./assets/${name}.svg`]}")`,
        } as CSSProperties
      }
    />
  );
}
