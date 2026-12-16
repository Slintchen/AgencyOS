// Apart from ChannelPicker: dice cards use it too, and they load with the first page.
import { Flag, MapPin } from "lucide-react";
import type { Said } from "./channels";
import "./channel-label.css";

/** Marks what was said in a scene or to a faction where several channels are shown together. */
export function ChannelLabel({ of: { scene, faction } }: { of: Said }) {
  return scene ? (
    <span className="sc-label" title="只有在这个场景里的玩家和主持人能看到">
      <MapPin size={11} aria-hidden />
      {scene.name}
    </span>
  ) : faction ? (
    <span className="sc-label" title="只有这个阵营的玩家和主持人能看到">
      <Flag size={11} aria-hidden />
      {faction}
    </span>
  ) : null;
}
