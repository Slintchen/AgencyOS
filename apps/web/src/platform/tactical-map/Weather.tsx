import * as React from "react";
import { type LiveScene } from "./live";
import { useReducedMotion } from "./motion";

type Props = { scene: LiveScene; volume: number; reducedMotion?: boolean; restoring?: boolean };

// The initial snapshot is the baseline. Consume later restored IDs too, even if the next
// normal update repeats them or the viewer changes their preferences in the meantime.
export function takeWeatherCue(
  last: { current: string | undefined },
  {
    effectId,
    effect,
    effectDurationMs,
  }: Pick<LiveScene, "effectId" | "effect" | "effectDurationMs">,
  restoring: boolean,
) {
  if (!effectId || effectId === last.current) return;
  last.current = effectId;
  if (restoring || !effect || effect === "none") return;
  return { id: effectId, effect, ms: effectDurationMs ?? (effect === "flash" ? 200 : 650) };
}

export function Weather({ scene, volume, reducedMotion, restoring = false }: Props) {
  const reduced = useReducedMotion(reducedMotion);
  const [cue, show] = React.useState<ReturnType<typeof takeWeatherCue>>();
  const last = React.useRef(scene.effectId);
  React.useEffect(() => {
    if (reduced || restoring || !scene.effectId) show(undefined);
    const next = takeWeatherCue(last, scene, restoring);
    if (!next) return;
    if (!reduced) show(next);
    const { effect } = next;
    if (volume && ["thunder", "steps", "door", "glass"].includes(effect)) {
      const audio = new AudioContext();
      const gain = audio.createGain();
      gain.connect(audio.destination);
      const source = audio.createBufferSource(),
        length = effect === "thunder" ? 1.5 : 0.45;
      const b = audio.createBuffer(1, Math.floor(audio.sampleRate * length), audio.sampleRate);
      const samples = b.getChannelData(0);
      for (let i = 0; i < samples.length; i++)
        samples[i] =
          (Math.random() * 2 - 1) *
          (effect === "steps" &&
          i % samples.length > samples.length * 0.28 &&
          i < samples.length * 0.65
            ? 0
            : 1);
      source.buffer = b;
      const filter = audio.createBiquadFilter();
      filter.type = effect === "glass" ? "highpass" : "lowpass";
      filter.frequency.value =
        effect === "glass" ? 5300 : effect === "door" ? 600 : effect === "steps" ? 950 : 210;
      gain.gain.value = volume * 0.6;
      gain.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + length);
      source.connect(filter);
      filter.connect(gain);
      source.onended = () => void audio.close();
      source.start();
    }
  }, [scene, reduced, restoring, volume]);
  // Volume and routine board updates must not cancel the cleanup timer for this ID.
  React.useEffect(() => {
    if (!cue) return;
    const timer = setTimeout(() => show(undefined), cue.ms + 60);
    return () => clearTimeout(timer);
  }, [cue]);
  const active = !reduced && !restoring && cue?.id === scene.effectId ? cue : undefined;
  return (
    <div
      aria-hidden="true"
      data-reduced={reduced}
      className={"tw-atmosphere " + (scene.weather ?? "clear") + " " + (active?.effect ?? "")}
      style={active && ({ "--tw-effect-ms": `${active.ms}ms` } as React.CSSProperties)}
    />
  );
}
