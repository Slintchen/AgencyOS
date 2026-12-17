import { useEffect, useRef, useState, type CSSProperties } from "react";
import { type LiveScene } from "./live";
export function Weather({ scene, volume }: { scene: LiveScene; volume: number }) {
  const [flash, show] = useState("");
  const [durationMs, setDurationMs] = useState(200);
  const last = useRef(scene.effectId);
  useEffect(() => {
    if (!scene.effectId || last.current === scene.effectId) return;
    last.current = scene.effectId;
    const effect = scene.effect ?? "none";
    const ms = scene.effectDurationMs ?? (effect === "flash" ? 200 : 650);
    setDurationMs(ms);
    show(effect);
    const timer = setTimeout(() => show(""), ms + 60);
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
    return () => clearTimeout(timer);
  }, [scene.effectId, scene.effect, scene.effectDurationMs, volume]);
  return (
    <div
      className={"tw-atmosphere " + (scene.weather ?? "clear") + " " + flash}
      style={{ "--tw-effect-ms": `${durationMs}ms` } as CSSProperties}
    />
  );
}
