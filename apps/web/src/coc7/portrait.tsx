import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { ImageUp, Trash2 } from "lucide-react";
import { API, ApiError, api, getToken, onSessionChange } from "../api";
import { Portrait } from "./ornaments";
import { CocError } from "./shared";
import type { Card } from "./types";

/** The server limit for `POST /coc7/characters/{id}/portrait` (`x-max-file-bytes` in the contract). */
const maxBytes = 4 * 1024 * 1024;
/** Photos larger than this, or wider or taller than `maxSide`, are scaled down before upload. */
const shrinkAbove = 1.5 * 1024 * 1024;
const maxSide = 1600;

// The image needs the bearer header, so it is fetched once per portrait and kept as an object URL.
// Each upload has a new portrait id, so a cached picture never goes stale. Pictures on screen are
// counted in `users`; of the rest only the most recently shown few are kept, and a picture that
// was replaced on its card is released at once. Signing out or in empties the whole cache.
type Loaded = { url: Promise<string>; users: number };
const loaded = new Map<string, Loaded>(); // least recently shown first
const keepOffScreen = 24;

function forget(portraitId: string) {
  const entry = loaded.get(portraitId);
  if (!entry) return;
  loaded.delete(portraitId);
  entry.url.then(URL.revokeObjectURL, () => {});
}
function forgetIfUnused(portraitId: string) {
  if (loaded.get(portraitId)?.users === 0) forget(portraitId);
}
function trim() {
  const unused = [...loaded].filter(([, entry]) => entry.users === 0).map(([id]) => id);
  for (const id of unused.slice(0, Math.max(0, unused.length - keepOffScreen))) forget(id);
}
onSessionChange(() => {
  for (const id of [...loaded.keys()]) forget(id);
});

// A long roster would otherwise ask for every picture at once; a few downloads run at a time and
// the rest wait. A finished download hands its turn straight to the next one in line.
const parallelDownloads = 4;
let running = 0;
const queue: (() => void)[] = [];
async function inTurn<T>(job: () => Promise<T>) {
  if (running < parallelDownloads) running++;
  else await new Promise<void>((go) => queue.push(go));
  try {
    return await job();
  } finally {
    const next = queue.shift();
    if (next) next();
    else running--;
  }
}

/** Takes the picture for display; `releasePortrait` must follow when it leaves the screen. */
function takePortrait(cardId: string, portraitId: string) {
  let entry = loaded.get(portraitId);
  if (entry) loaded.delete(portraitId);
  else {
    const token = getToken();
    const created: Loaded = {
      users: 0,
      url: inTurn(() =>
        fetch(`${API}/coc7/characters/${cardId}/portrait`, {
          headers: { Authorization: `Bearer ${token}` },
        }).then((r) => {
          if (!r.ok) throw new Error(String(r.status));
          return r.blob();
        }),
      ).then((blob) => URL.createObjectURL(blob)),
    };
    // A failed load is forgotten so that the next render can try again.
    created.url.catch(() => loaded.get(portraitId) === created && loaded.delete(portraitId));
    entry = created;
  }
  loaded.set(portraitId, entry); // now the most recently shown
  entry.users++;
  return entry.url;
}
function releasePortrait(portraitId: string) {
  const entry = loaded.get(portraitId);
  if (!entry) return;
  entry.users = Math.max(0, entry.users - 1);
  trim();
}

/** The investigator's own picture, or the drawn silhouette when there is none or it cannot load. */
export function CardPortrait({
  card,
  preview,
  hold,
}: {
  card: Pick<Card, "id" | "portrait"> & { profile: { name: string } };
  /** A picture chosen for a card that is not saved yet. */
  preview?: string;
  /** Show the silhouette and download nothing yet (the card is off screen). */
  hold?: boolean;
}) {
  const portraitId = card.portrait?.id;
  const [src, setSrc] = useState("");
  const lastShown = useRef<{ cardId: string; portraitId?: string } | null>(null);
  useEffect(() => {
    // The same card with a different picture: the old one was replaced or removed, so it goes.
    const last = lastShown.current;
    if (last?.portraitId && last.cardId === card.id && last.portraitId !== portraitId)
      forgetIfUnused(last.portraitId);
    lastShown.current = { cardId: card.id, portraitId };
    let live = true;
    setSrc("");
    if (!portraitId || preview || hold) return;
    takePortrait(card.id, portraitId)
      .then((url) => live && setSrc(url))
      .catch(() => {});
    return () => {
      live = false;
      releasePortrait(portraitId);
    };
  }, [card.id, portraitId, preview, hold]);
  const shown = preview || src;
  return shown ? (
    <img src={shown} alt={`${card.profile.name || "调查员"}的立绘`} />
  ) : (
    <Portrait id={card.id} />
  );
}

/**
 * The photograph frame of a roster entry. Its picture is held only while the entry is on or near
 * the screen: a long roster neither fetches every full-size portrait on opening nor keeps them
 * all after scrolling past. A picture that leaves the screen goes back to the cache, which keeps
 * only the most recent few.
 */
export function DossierAvatar({ card }: { card: Card }) {
  const frame = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    if (typeof IntersectionObserver === "undefined") return setNear(true);
    const watch = new IntersectionObserver(
      (entries) => setNear(entries[entries.length - 1].isIntersecting),
      { rootMargin: "300px" },
    );
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  return (
    <div className="abyss-avatar" ref={frame}>
      <CardPortrait card={card} hold={!near} />
    </div>
  );
}

/** Reads the chosen file, scaling large photos down so they upload quickly and fit the limit. */
export async function preparePortrait(file: File): Promise<Blob> {
  if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type))
    throw new Error("立绘只支持 PNG、JPEG、WebP 和 GIF 图片。");
  // Shrinking a GIF would drop its animation, so it is only checked against the limit.
  if (file.type === "image/gif") {
    if (file.size > maxBytes) throw new Error("GIF 立绘不能超过 4 MB。");
    return file;
  }
  let image: ImageBitmap;
  try {
    image = await createImageBitmap(file);
  } catch {
    throw new Error("无法读取这张图片，请换一张试试。");
  }
  const scale = Math.min(1, maxSide / Math.max(image.width, image.height));
  if (file.size <= shrinkAbove && scale === 1) {
    image.close();
    return file;
  }
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(image.width * scale);
  canvas.height = Math.round(image.height * scale);
  canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/webp", 0.88));
  if (!blob || blob.size > maxBytes) throw new Error("图片太大，请换一张小于 4 MB 的图片。");
  return blob;
}

export async function uploadPortrait(cardId: string, image: Blob) {
  const body = new FormData();
  body.append("file", image, "portrait");
  try {
    return await api<Card>(`/coc7/characters/${cardId}/portrait`, { method: "POST", body });
  } catch (e) {
    // A proxy may refuse a large body before the server can explain why.
    if (e instanceof ApiError && e.status === 413)
      throw new Error("立绘不能超过 4 MB。", { cause: e });
    throw e;
  }
}

export function removePortrait(cardId: string) {
  return api<Card>(`/coc7/characters/${cardId}/portrait`, { method: "DELETE" });
}

/**
 * The photograph on the editing page. A saved card uploads at once; for a new card the picture
 * waits in `pending` until the card exists. It sits outside the sheet form, so it can still be
 * changed while the card is enrolled. `children` is the title shown beside the photograph.
 */
export function PortraitEditor({
  card,
  name,
  pending,
  setPending,
  changed,
  disabled = false,
  onBusy,
  children,
}: {
  card: Card | null;
  name: string;
  pending: Blob | null;
  setPending: (image: Blob | null) => void;
  /** Receives the card with its new portrait; nothing else on it should be taken over. */
  changed: (card: Card) => void;
  /** Set while the form saves: a picture chosen then could miss a card that is being created. */
  disabled?: boolean;
  /** Tells the form while a picture is being read or sent, so it does not save without it. */
  onBusy?: (busy: boolean) => void;
  children: ReactNode;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [standIn] = useState(() => crypto.randomUUID()),
    [busy, setBusy] = useState(false),
    [confirming, setConfirming] = useState(false),
    [error, setError] = useState(""),
    [pendingUrl, setPendingUrl] = useState("");
  useEffect(() => {
    if (!pending) return setPendingUrl("");
    const url = URL.createObjectURL(pending);
    setPendingUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [pending]);
  useEffect(() => onBusy?.(busy), [busy, onBusy]);
  const has = card ? !!card.portrait : !!pending;
  const locked = busy || disabled;
  async function pick(file?: File) {
    if (!file) return;
    setBusy(true);
    setError("");
    setConfirming(false);
    try {
      const image = await preparePortrait(file);
      if (card) changed(await uploadPortrait(card.id, image));
      else setPending(image);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  }
  async function remove() {
    setError("");
    setConfirming(false);
    if (!card) return setPending(null);
    setBusy(true);
    try {
      changed(await removePortrait(card.id));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="abyss-dossier-head">
      <div className="abyss-avatar">
        <CardPortrait
          card={card ?? { id: standIn, portrait: null, profile: { name } }}
          preview={card ? undefined : pendingUrl}
        />
      </div>
      <div>
        {children}
        <div className="abyss-portrait-actions">
          <input
            ref={input}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            hidden
            onChange={(e) => void pick(e.target.files?.[0])}
          />
          <button type="button" disabled={locked} onClick={() => input.current?.click()}>
            <ImageUp size={16} />
            {busy ? "正在处理…" : has ? "更换立绘" : "上传立绘"}
          </button>
          {has &&
            (confirming ? (
              <span className="abyss-portrait-confirm">
                <button
                  type="button"
                  className="abyss-danger"
                  disabled={locked}
                  onClick={() => void remove()}
                >
                  确认移除
                </button>
                <button type="button" disabled={locked} onClick={() => setConfirming(false)}>
                  取消
                </button>
              </span>
            ) : (
              <button type="button" disabled={locked} onClick={() => setConfirming(true)}>
                <Trash2 size={16} />
                移除立绘
              </button>
            ))}
          <span className="abyss-portrait-hint">
            {card ? "PNG、JPEG、WebP 或 GIF，最大 4 MB，大图会自动缩小。" : "保存档案时一并上传。"}
          </span>
        </div>
        <CocError error={error} />
      </div>
    </div>
  );
}
