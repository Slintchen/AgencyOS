import type { CSSProperties, ReactNode } from "react";
import "./hall-dossier.css";

// Decorative pieces of the `dossier` hall layout (the standard theme's hall). Everything here is
// aria-hidden: the module cards inside carry the names, states and actions.

const CLIP_PATH = "M28 30V82a10 10 0 0 1-20 0V20a14 14 0 0 1 28 0V88a18 18 0 0 1-36 0V36";

export function PaperClip({ className }: { className?: string }) {
  return (
    <svg
      className={["hall-clip", className].filter(Boolean).join(" ")}
      viewBox="-3 -3 46 116"
      fill="none"
      strokeLinecap="round"
      aria-hidden="true"
      focusable="false"
    >
      <path className="hall-clip-wire" d={CLIP_PATH} />
      <path className="hall-clip-shine" d={CLIP_PATH} />
    </svg>
  );
}

export function WarningMark() {
  return (
    <svg
      className="hall-warning-mark"
      viewBox="0 0 48 44"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M24 4L45 40H3Z" strokeWidth="4" strokeLinejoin="round" />
      <path d="M24 17V27" strokeWidth="4" strokeLinecap="round" />
      <circle cx="24" cy="33.5" r="2.6" />
    </svg>
  );
}

type ScrapKind = "plain" | "ruled" | "dot" | "accent" | "tint" | "pale" | "ink" | "torn";
type Scrap = {
  side: "top" | "right" | "bottom" | "left";
  /** Distance along the side, as a share of the stack. */
  along: string;
  /** How far the scrap sits outside the stack, in px. */
  out: number;
  width: number;
  height: number;
  turn: number;
  kind: ScrapKind;
};

const scraps: Scrap[] = [
  { side: "top", along: "11%", out: 44, width: 18, height: 13, turn: -20, kind: "plain" },
  { side: "top", along: "57%", out: 34, width: 9, height: 9, turn: 0, kind: "accent" },
  { side: "top", along: "76%", out: 46, width: 30, height: 12, turn: 9, kind: "ruled" },
  { side: "left", along: "9%", out: 54, width: 24, height: 32, turn: -14, kind: "plain" },
  { side: "left", along: "27%", out: 32, width: 10, height: 10, turn: 0, kind: "dot" },
  { side: "left", along: "46%", out: 60, width: 42, height: 15, turn: 22, kind: "ruled" },
  { side: "left", along: "68%", out: 30, width: 12, height: 18, turn: 30, kind: "accent" },
  { side: "left", along: "85%", out: 52, width: 22, height: 22, turn: 8, kind: "tint" },
  { side: "right", along: "6%", out: 46, width: 14, height: 14, turn: 18, kind: "ink" },
  { side: "right", along: "22%", out: 60, width: 32, height: 42, turn: 12, kind: "torn" },
  { side: "right", along: "42%", out: 34, width: 9, height: 9, turn: 0, kind: "dot" },
  { side: "right", along: "58%", out: 54, width: 12, height: 20, turn: -24, kind: "accent" },
  { side: "right", along: "79%", out: 56, width: 44, height: 15, turn: -10, kind: "ruled" },
  { side: "bottom", along: "17%", out: 62, width: 18, height: 26, turn: 40, kind: "plain" },
  { side: "bottom", along: "44%", out: 46, width: 10, height: 10, turn: 0, kind: "tint" },
  { side: "bottom", along: "69%", out: 64, width: 36, height: 20, turn: -16, kind: "pale" },
  { side: "bottom", along: "92%", out: 50, width: 9, height: 14, turn: 52, kind: "accent" },
];

function scrapStyle({ side, along, out, width, height, turn }: Scrap): CSSProperties {
  const style: CSSProperties = { width, height, rotate: `${turn}deg` };
  if (side === "top" || side === "bottom") style.left = along;
  else style.top = along;
  style[side] = -out;
  return style;
}

/** The clipped paper stack on a desk, with scraps around it. */
export function DossierDesk({ children }: { children: ReactNode }) {
  return (
    <div className="hall-dossier">
      <div className="hall-dossier-sheets" aria-hidden="true">
        <span />
        <span />
        <span />
        <span />
      </div>
      <div className="hall-dossier-scraps" aria-hidden="true">
        {scraps.map((scrap, index) => (
          <span
            key={index}
            className="hall-scrap"
            data-kind={scrap.kind}
            data-side={scrap.side}
            style={scrapStyle(scrap)}
          />
        ))}
      </div>
      <div className="hall-dossier-page">
        <PaperClip className="hall-dossier-clip is-a" />
        <PaperClip className="hall-dossier-clip is-b" />
        <PaperClip className="hall-dossier-clip is-c" />
        {children}
      </div>
    </div>
  );
}

/** The steps a dossier theme lists under its heading, numbered 01, 02, ... */
export function DossierSteps({ steps }: { steps: readonly string[] }) {
  if (!steps.length) return null;
  return (
    <ol className="hall-steps" aria-label="跑团流程">
      {steps.map((step, index) => (
        <li key={index}>
          <span className="hall-steps-number" aria-hidden="true">
            {String(index + 1).padStart(2, "0")}
          </span>
          <span>{step}</span>
        </li>
      ))}
    </ol>
  );
}

/**
 * A folder around one module card. The folder belongs to the theme; the card inside keeps the
 * look its module declares.
 */
export function DossierFolder({
  code,
  mark,
  label,
  children,
}: {
  code: string;
  mark?: string;
  label: string;
  children: ReactNode;
}) {
  const style = mark ? ({ "--hall-folder-mark": mark } as CSSProperties) : undefined;
  return (
    <div className="hall-folder" style={style}>
      <span className="hall-folder-tab" aria-hidden="true">
        <i />
        档案 · {code}
      </span>
      <div className="hall-folder-sheet">
        <PaperClip className="hall-folder-clip" />
        {children}
      </div>
      <div className="hall-folder-pocket" aria-hidden="true">
        <span>{label}</span>
      </div>
    </div>
  );
}
