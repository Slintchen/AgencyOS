import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import { ArrowUpRight } from "lucide-react";
import "./field-arrival.css";

const arrivalDuration = 6400;
const phases = [
  {
    at: 0,
    title: "正在锚定现实",
    en: "ESTABLISHING REALITY ANCHOR",
    detail: "请保持自我。请确认您仍是您。",
  },
  {
    at: 1500,
    title: "穿越认知边界",
    en: "CROSSING THE PERCEPTION BOUNDARY",
    detail: "已知世界之外，仍有工作需要完成。",
  },
  {
    at: 3100,
    title: "异常信号介入",
    en: "UNEXPECTED PRESENCE DETECTED",
    detail: "不要回应来自通道另一侧的声音。",
  },
  {
    at: 4400,
    title: "现实锚点已锁定",
    en: "REALITY ANCHOR LOCKED",
    detail: "保护现实。收容异常。控制自己。",
  },
  {
    at: 5500,
    title: "欢迎进入外勤",
    en: "WELCOME TO FIELD OPERATIONS",
    detail: "您今日的工作，将使一切正常。",
  },
];

export function FieldArrival({
  ready,
  missionCode,
  missionName,
  children,
}: {
  ready: boolean;
  missionCode?: string;
  missionName?: string;
  children: ReactNode;
}) {
  const [done, setDone] = useState(false);
  const content = useRef<HTMLDivElement>(null);
  const complete = useCallback(() => setDone(true), []);
  useEffect(() => {
    if (done)
      content.current
        ?.querySelector<HTMLElement>(".field-mission h1")
        ?.focus({ preventScroll: true });
  }, [done]);
  const playing = ready && !done;
  return (
    <>
      <div ref={content} inert={playing ? true : undefined}>
        {children}
      </div>
      {playing && (
        <ArrivalSequence
          missionCode={missionCode}
          missionName={missionName}
          onComplete={complete}
        />
      )}
    </>
  );
}

function ArrivalSequence({
  missionCode,
  missionName,
  onComplete,
}: {
  missionCode?: string;
  missionName?: string;
  onComplete: () => void;
}) {
  const [phase, setPhase] = useState(0);
  const skip = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const graphicId = useId();
  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    const timers = reduced.matches
      ? []
      : phases.slice(1).map((step, i) => window.setTimeout(() => setPhase(i + 1), step.at));
    timers.push(window.setTimeout(onComplete, reduced.matches ? 900 : arrivalDuration));
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onComplete();
      }
      if (event.key === "Tab") {
        event.preventDefault();
        skip.current?.focus();
      }
    };
    const onPreference = () => {
      if (reduced.matches) onComplete();
    };
    document.addEventListener("keydown", onKey);
    reduced.addEventListener("change", onPreference);
    skip.current?.focus({ preventScroll: true });
    return () => {
      timers.forEach(window.clearTimeout);
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", onKey);
      reduced.removeEventListener("change", onPreference);
    };
  }, [onComplete]);
  return (
    <section
      className={`field-arrival arrival-phase-${phase}`}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      style={{ "--arrival-duration": `${arrivalDuration}ms` } as CSSProperties}
    >
      <div className="arrival-grid" aria-hidden="true" />
      <div className="arrival-horizon" aria-hidden="true" />
      <div className="arrival-scan" aria-hidden="true" />
      <header className="arrival-topline">
        <span>
          <i /> TRIANGLE AGENCY <b>/</b> FIELD DIVISION
        </span>
        <span className="arrival-classification">机构专线 · 仅限内部</span>
      </header>
      <div className="arrival-side arrival-side-left" aria-hidden="true">
        <span>REALITY IS A SHARED RESPONSIBILITY</span>
        <b>△ / 03</b>
      </div>
      <div className="arrival-side arrival-side-right" aria-hidden="true">
        <span>DO NOT TRUST THE INTERFERENCE</span>
        <b>∴ / 06</b>
      </div>
      <div className="arrival-center">
        <div className="arrival-mission">
          <span>FIELD ASSIGNMENT</span>
          <b>{missionCode || "AGENCY / FIELD"}</b>
        </div>
        <div className="arrival-aperture" aria-hidden="true">
          <svg viewBox="-300 -275 600 550" className="arrival-geometry">
            <defs>
              <linearGradient id={`${graphicId}-edge`} x1="0" y1="0" x2="1" y2="1">
                <stop stopColor="#f6f3df" />
                <stop offset=".48" stopColor="#8baca8" />
                <stop offset="1" stopColor="#de2542" />
              </linearGradient>
              <radialGradient id={`${graphicId}-core`}>
                <stop stopColor="#f74d60" stopOpacity=".24" />
                <stop offset="1" stopColor="#e82542" stopOpacity="0" />
              </radialGradient>
            </defs>
            <circle r="230" fill={`url(#${graphicId}-core)`} />
            <g className="arrival-reticle">
              <circle r="217" />
              <circle r="231" strokeDasharray="1 11" />
              <path d="M-260 0h42M218 0h42M0 -258v30M0 228v30" />
            </g>
            <g className="arrival-tunnel">
              {Array.from({ length: 9 }, (_, i) => (
                <g key={i} className="arrival-depth" style={{ "--layer": i } as CSSProperties}>
                  <path
                    d="M0 -190 164.54 95H-164.54Z"
                    fill="none"
                    stroke={`url(#${graphicId}-edge)`}
                  />
                </g>
              ))}
            </g>
            <g className="arrival-core">
              <g className="arrival-fragment arrival-fragment-a">
                <path d="M0 -129 36 -20H-36Z" />
              </g>
              <g className="arrival-fragment arrival-fragment-b">
                <path d="M-112 65 -36 -20 0 65Z" />
              </g>
              <g className="arrival-fragment arrival-fragment-c">
                <path d="M112 65 0 65 36 -20Z" />
              </g>
              <path
                className="arrival-core-outline"
                d="M0 -129 112 65H-112Z M0 -52 45 26H-45Z"
                fillRule="evenodd"
              />
            </g>
            <path className="arrival-crosshair" d="M-265 105 265 -105M0 -240V240" />
            <g className="arrival-coordinates">
              <text x="-247" y="-173">
                Δ 0.003
              </text>
              <text x="174" y="160">
                R / STABLE
              </text>
              <text x="-212" y="195">
                [ YOU ARE HERE ]
              </text>
            </g>
            <g className="arrival-lock">
              <path d="M-188 -145h-24v24M188 -145h24v24M-188 145h-24v-24M188 145h24v-24" />
            </g>
          </svg>
          <span className="arrival-anomaly">非预期现实重叠 / UNREGISTERED REALITY</span>
        </div>
        <div className="arrival-status" role="status" aria-live="polite" aria-atomic="true">
          <span className="arrival-status-en">{phases[phase].en}</span>
          <h2 id={titleId}>
            {phases[phase].title}
            <span className="arrival-title-echo" aria-hidden="true">
              {phases[phase].title}
            </span>
          </h2>
          <p>{phases[phase].detail}</p>
        </div>
        <div className="arrival-progress" aria-hidden="true">
          <span />
          <span />
          <span />
        </div>
        <p className="arrival-assignment">{missionName || "外勤行动"}</p>
      </div>
      <footer className="arrival-bottomline">
        <span>
          保护现实。
          <br />
          <b>让世界继续，若无其事。</b>
        </span>
        <button type="button" ref={skip} onClick={onComplete} aria-label="跳过外勤入场动画">
          跳过接入 <span>ESC</span>
          <ArrowUpRight size={15} />
        </button>
      </footer>
      <div className="arrival-shutter" aria-hidden="true" />
    </section>
  );
}
