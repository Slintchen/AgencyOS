import { useEffect, useRef, useState } from "react";
import { useCompanionActive } from "../../mobile/companion/activity";

const titles = { explore: "探索曲", battle: "战斗曲" };
type Track = keyof typeof titles;

// Only open a local file after consent. A pending play() may reject after a switch or unmount.
export function openTrack(audio: HTMLAudioElement, file: File, onFailure: () => void, offset = 0) {
  const url = URL.createObjectURL(file);
  let active = true;
  const fail = () => {
    if (active) onFailure();
  };
  audio.onerror = fail;
  audio.src = url;
  if (offset > 0) audio.currentTime = offset;
  void audio.play().catch(fail);
  return () => {
    active = false;
    audio.onerror = null;
    audio.pause();
    const elapsed = audio.currentTime;
    audio.removeAttribute("src");
    audio.load();
    URL.revokeObjectURL(url);
    return elapsed;
  };
}

export function Music({ battle }: { battle: boolean }) {
  const companion = useCompanionActive();
  const audio = useRef<HTMLAudioElement>(null);
  const offsets = useRef(new WeakMap<File, number>());
  const [files, setFiles] = useState<Partial<Record<Track, File>>>({});
  const [volume, setVolume] = useState(30);
  const [enabled, setEnabled] = useState(false);
  const [failed, setFailed] = useState(false);
  const track = battle ? "battle" : "explore";
  const file = files[track];

  useEffect(() => {
    if (audio.current) audio.current.volume = volume / 100;
  }, [volume]);

  useEffect(() => {
    if (!audio.current || !enabled || !file || companion) return;
    const times = offsets.current;
    const stop = openTrack(
      audio.current,
      file,
      () => {
        setFailed(true);
        setEnabled(false);
      },
      times.get(file),
    );
    return () => {
      times.set(file, stop());
    };
  }, [file, enabled, companion]);

  return (
    <details className="enc-music">
      <summary>
        本机配乐 ·{" "}
        {companion
          ? "副屏静音"
          : failed
            ? "播放失败"
            : enabled
              ? file
                ? titles[track]
                : "当前无曲目"
              : "已暂停"}
      </summary>
      <div className="enc-stack">
        <p>仅选择你有权播放的本机音频。文件不上传、不共享；启用后随进出战斗切换，缺曲时静音。</p>
        <div className="enc-grid">
          {(["explore", "battle"] as const).map((key) => (
            <label key={key}>
              {titles[key]}
              <input
                type="file"
                accept=".mp3,.wav,.ogg,.flac,.m4a,.aac,.opus,.webm"
                onChange={(e) => {
                  const selected = e.currentTarget.files?.[0];
                  setEnabled(false);
                  const invalid =
                    !!selected && !/\.(mp3|wav|ogg|flac|m4a|aac|opus|webm)$/i.test(selected.name);
                  if (invalid) e.currentTarget.value = "";
                  setFailed(invalid);
                  setFiles((old) => ({ ...old, [key]: invalid ? undefined : selected }));
                }}
              />
            </label>
          ))}
        </div>
        <div className="enc-line">
          <button
            type="button"
            className="p-btn small"
            disabled={companion || (!files.explore && !files.battle)}
            onClick={() => {
              setFailed(false);
              setEnabled(!enabled);
            }}
          >
            {enabled ? "暂停配乐" : "确认有播放权并启用"}
          </button>
          <label className="enc-line">
            音量 {volume}%
            <input
              type="range"
              min={0}
              max={100}
              value={volume}
              onChange={(e) => setVolume(e.target.valueAsNumber)}
            />
          </label>
        </div>
        {failed && <p role="alert">浏览器拒绝播放或不支持此音频，请重新启用或更换文件。</p>}
        <audio loop ref={audio} />
      </div>
    </details>
  );
}
