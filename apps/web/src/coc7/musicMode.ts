import type { RulesModule } from "../platform/types";

/** Pre-candidate servers also return features.music=false. Only the platform announcement
 * gives this switch meaning. Never pick the legacy path on a failed candidate request. */
export function musicMode(
  module: RulesModule | undefined,
  hasCapability: (name: string) => boolean,
  seated: boolean,
  status: "active" | "completed" | "recruiting",
) {
  if (!seated || status === "recruiting" || module?.id !== "coc7" || module.state !== "running")
    return;
  if (hasCapability("tables.music-v1"))
    return module.tables.features?.music === true ? "platform" : undefined;
  if (hasCapability("coc7.music") && module.capabilities.includes("coc7.music")) return "legacy";
}

/** Removing a mounted <audio> node does not by itself stop the media resource. */
export function releaseLegacyAudio(
  player: Pick<HTMLAudioElement, "pause" | "removeAttribute" | "load">,
) {
  player.pause();
  player.removeAttribute("src");
  player.load();
}
