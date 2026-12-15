// Apart from SceneChannels: dice cards use it too, and they load with the first page.
import { MapPin } from "lucide-react";
import type { SceneTag } from "./channels";
import "./scene-label.css";

/** Marks a message of one scene where several channels are shown together. */
export function SceneLabel({ scene }: { scene?: SceneTag | null }) {
  return scene ? (
    <span className="sc-label" title="只有在这个场景里的玩家和主持人能看到">
      <MapPin size={11} aria-hidden />
      {scene.name}
    </span>
  ) : null;
}
