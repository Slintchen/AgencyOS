import { useEffect, useState } from "react";
import { actors, library, readNotices } from "../tactical-map/library";
import walls from "../tactical-map/inn-walls.png";
import portraits from "../tactical-map/pawns.png";
import logo from "../../assets/run/logo.webp";
import cell from "./cell.svg";
import ground from "../../assets/run/ground.webp";
import rugs from "../../assets/run/rugs.webp";
import objects from "../../assets/run/objects.webp";
import props from "../../assets/run/props.webp";
import lights from "../../assets/run/lights.webp";
import { mapAssetLoader } from "./mapReadinessAssets";
import "./mapReadiness.css";

const parts = import.meta.glob<string>("../tactical-map/art/parts/*.png", {
  eager: true,
  query: "?url&no-inline",
  import: "default",
});

const prepareAssets = mapAssetLoader(
  [
    // The shell and sample chapter illustrations remount when switching manuscripts.
    logo,
    cell,
    ground,
    rugs,
    objects,
    props,
    lights,
    walls,
    portraits,
    ...[...library.values(), ...actors].map(({ url }) => url),
    ...Object.values(parts),
  ],
  async () => (await import("../character-packs/official")).officialPack(),
);

async function prepare() {
  // Studio doesn't use both display faces until the first full-screen session.
  // Preload them too; the system font is a safe fallback if a face is missing.
  const [missing, notices] = await Promise.all([
    prepareAssets(),
    readNotices().then(
      () => true,
      () => false,
    ),
    Promise.allSettled([
      document.fonts.load("900 16px RunSC", "地图"),
      document.fonts.load("700 16px RunPoppins", "AgencyOS"),
    ]),
  ]);
  return notices ? missing : [...missing, "素材署名与许可"];
}

// Opt in once per document, not once per manuscript. Text-only authors should
// not have to fetch the character archive and all the editor's textures.
let lastAttempt: Promise<string[]> | undefined;

export function MapReadiness() {
  const [attempt, setAttempt] = useState(() => lastAttempt);
  const [missing, setMissing] = useState<string[]>();
  function start() {
    setMissing(undefined);
    lastAttempt = prepare();
    setAttempt(lastAttempt);
  }
  useEffect(() => {
    if (!attempt) return;
    let active = true;
    void attempt.then((result) => {
      if (active) setMissing(result);
    });
    return () => {
      active = false;
    };
  }, [attempt]);

  return (
    <div className="studio-map-readiness" role="status" aria-live="polite">
      {!attempt ? (
        <button type="button" onClick={start}>
          准备地图离线编辑
        </button>
      ) : !missing ? (
        "正在准备地图离线素材…"
      ) : missing.length ? (
        <>
          <span>尚缺地图素材：{missing.join("、")}。原稿保留，请联网重试。</span>
          <button type="button" onClick={start}>
            重试准备
          </button>
        </>
      ) : (
        "地图离线编辑已就绪 · 断网后请保持本页打开，不要刷新"
      )}
    </div>
  );
}
