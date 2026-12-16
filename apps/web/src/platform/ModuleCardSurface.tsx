import { useState, type CSSProperties, type ReactNode } from "react";
import type { ModuleCardAppearance } from "./types";
import "./pixel.css";
import "./module-card-materials.css";

function accentText(color: string) {
  const channels = [1, 3, 5].map((start) => {
    const value = Number.parseInt(color.slice(start, start + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  const [red, green, blue] = channels;
  const luminance = red * 0.2126 + green * 0.7152 + blue * 0.0722;
  // Choose the text color with the higher contrast against the accent.
  return luminance > 0.179 ? "#000" : "#fff";
}

// The fixed panel spans give the cream card its staggered seams without using artwork as UI.
const tileSpans = [2, 1, 1, 1, 1, 2, 1, 1, 1, 1, 3, 1, 1, 1, 2, 2, 1, 1];

type ModuleCardSurfaceProps = {
  appearance?: ModuleCardAppearance;
  name: string;
  unavailable?: boolean;
  className?: string;
  children: ReactNode;
};

export function ModuleCardSurface(props: ModuleCardSurfaceProps) {
  const { appearance } = props;
  // Reset the asset result on URL changes, for any card using this surface.
  return (
    <CardSurface key={JSON.stringify([appearance?.coverUrl, appearance?.iconUrl])} {...props} />
  );
}

function CardSurface({
  appearance,
  name,
  unavailable,
  className,
  children,
}: ModuleCardSurfaceProps) {
  const [coverLoaded, setCoverLoaded] = useState(false);
  const [iconLoaded, setIconLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const { material, coverUrl, iconUrl, accent } = appearance ?? {};
  const ready = !failed && (!coverUrl || coverLoaded) && (!iconUrl || iconLoaded);
  const themed = ready && Boolean(material || coverUrl || iconUrl || accent);
  const activeMaterial = themed ? (material ?? "ceramic") : undefined;
  const style =
    themed && accent
      ? ({
          "--module-accent": accent,
          "--module-accent-text": accentText(accent),
        } as CSSProperties)
      : undefined;

  return (
    <section
      className={["p-card", "module-card", unavailable && "muted", className]
        .filter(Boolean)
        .join(" ")}
      data-module-material={activeMaterial}
      data-module-icon={themed && iconUrl ? true : undefined}
      aria-label={name}
      style={style}
    >
      <div className="module-card-panel">
        {activeMaterial === "ceramic" && (
          <div className="module-card-tiles" aria-hidden="true">
            {tileSpans.map((span, index) => (
              <div key={index} style={{ gridColumn: `span ${span}` }} />
            ))}
          </div>
        )}
        {coverUrl && !failed && (
          <img
            className="module-card-cover"
            hidden={!themed}
            src={coverUrl}
            alt=""
            referrerPolicy="no-referrer"
            onLoad={() => setCoverLoaded(true)}
            onError={() => setFailed(true)}
          />
        )}
        {iconUrl && !failed && (
          <img
            className="module-card-icon"
            hidden={!themed}
            src={iconUrl}
            alt=""
            referrerPolicy="no-referrer"
            onLoad={() => setIconLoaded(true)}
            onError={() => setFailed(true)}
          />
        )}
        <div className="module-card-content">{children}</div>
      </div>
    </section>
  );
}
