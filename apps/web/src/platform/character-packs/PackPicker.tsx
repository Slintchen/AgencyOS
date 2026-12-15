import { useEffect, useRef, useState, type DragEvent } from "react";
import { Download, Share2, Trash2, FolderPlus } from "lucide-react";
import {
  officialId,
  type Catalog,
  type Manifest,
} from "../../../../../packages/character-pack-format/character-pack-format.js";
import { getCatalog, downloadPack, localPacks, localFile, persist } from "./storage";
import type { Pack, Outfit } from "./archive";
import "./packs.css";

const message = (e: unknown) => (e instanceof Error ? e.message : "素材包处理失败。");
const empty: Catalog = { sharing: false, items: [] };
type Option = { key: string; name: string; note: string; disabled?: boolean };
export function usePacks(owner?: string) {
  const [catalog, setCatalog] = useState(empty),
    [locals, setLocals] = useState<Manifest[]>([]);
  const [active, setActive] = useState<{
      key: string;
      pack: Pack;
      revision: number;
      digest?: string;
    }>(),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null),
    job = useRef(0);
  useEffect(() => {
    if (!owner) return;
    let live = true,
      revision = 0;
    function refresh() {
      const ticket = ++revision;
      getCatalog()
        .then((c) => {
          if (live && ticket === revision) {
            setCatalog(c);
            setActive((old) =>
              old?.digest && !c.items.some((i) => i.sha256 === old.digest) ? undefined : old,
            );
          }
        })
        .catch(() => {
          if (live && ticket === revision) setCatalog(empty);
        });
    }
    refresh();
    window.addEventListener("focus", refresh);
    const poll = window.setInterval(() => {
      if (!document.hidden) refresh();
    }, 60000);
    localPacks(owner)
      .then((list) => {
        if (live) setLocals(list);
      })
      .catch(() => {
        if (live) setError("浏览器未开放本地存储，个人素材包不可用。");
      });
    return () => {
      live = false;
      job.current += 1;
      window.clearInterval(poll);
      window.removeEventListener("focus", refresh);
    };
  }, [owner]);
  const official = catalog.items.find((p) => p.id === officialId);
  const options: Option[] = owner
    ? [
        {
          key: "gm:" + officialId,
          name: "AgencyOS-64px",
          note: official ? "官方 · 64 px" : "官方 · 暂不可用",
          disabled: !official,
        },
        ...catalog.items
          .filter((p) => p !== official)
          .map((p) => ({ key: "gm:" + p.id, name: p.name, note: "平台 · " + p.format })),
        ...locals.map((p) => ({ key: "local:" + p.id, name: p.name, note: "本机 · " + p.format })),
      ]
    : [];
  async function run(
    task: () => Promise<{ key: string; pack: Pack; digest?: string } | undefined>,
  ) {
    const id = ++job.current;
    setBusy(true);
    setError("");
    try {
      const result = await task();
      if (id === job.current && result) setActive({ ...result, revision: id });
    } catch (e) {
      if (id === job.current) setError(message(e));
    } finally {
      if (id === job.current) setBusy(false);
    }
  }
  function select(key: string) {
    if (!owner) return;
    void run(async () => {
      const info = catalog.items.find((p) => "gm:" + p.id === key);
      const bytes = info ? await downloadPack(info) : await localFile(owner, key.slice(6));
      if (!bytes) throw Error("未找到素材包，请重新导入。");
      const { openPack } = await import("./archive");
      return { key, pack: await openPack(bytes), digest: info?.sha256 };
    });
  }
  function add(file?: File) {
    if (!file || !owner || busy) return;
    void run(async () => {
      const { openPack, readFile } = await import("./archive");
      const bytes = await readFile(file),
        pack = await openPack(bytes),
        m = pack.manifest;
      if (
        locals.some((p) => p.id === m.id) &&
        !window.confirm(`已存在同 ID 的本机包。用「${m.name}」替换它及默认搭配？`)
      )
        return;
      await persist(owner, m, bytes);
      setLocals(await localPacks(owner));
      return { key: "local:" + m.id, pack };
    });
  }
  function clear() {
    job.current += 1;
    setBusy(false);
    setError("");
    setActive(undefined);
  }
  function remove() {
    if (
      !owner ||
      !active ||
      !window.confirm(`从本机移除「${active.pack.manifest.name}」？已保存的成品不受影响。`)
    )
      return;
    void run(async () => {
      await persist(owner, active.pack.manifest);
      setLocals(await localPacks(owner));
      setActive(undefined);
      return undefined;
    });
  }
  const drop = owner
    ? {
        onDragOver: (e: DragEvent) => {
          if (e.dataTransfer.types.includes("Files")) e.preventDefault();
        },
        onDrop: (e: DragEvent) => {
          e.preventDefault();
          e.stopPropagation();
          add(e.dataTransfer.files[0]);
        },
      }
    : {};
  const tools = owner && (
    <>
      <input
        ref={input}
        type="file"
        hidden
        accept=".zip,.charpack,.png"
        aria-label="导入本机素材包"
        onChange={(e) => {
          add(e.currentTarget.files?.[0]);
          e.currentTarget.value = "";
        }}
      />
      <button
        type="button"
        className="cp-add"
        disabled={busy}
        onClick={() => input.current?.click()}
      >
        <FolderPlus />
        添加本机包
      </button>
    </>
  );
  const details = owner && (
    <div className="cp-info">
      {active ? (
        <>
          <span>
            <strong>{active.pack.manifest.name}</strong> ·{" "}
            {active.key.startsWith("local:") ? "仅本机" : "平台"} · {active.pack.manifest.format} ·
            作者：{active.pack.manifest.author}{" "}
            {active.pack.manifest.license && ` / ${active.pack.manifest.license}`}
          </span>
          {active.key.startsWith("local:") && (
            <button type="button" disabled={busy} onClick={remove}>
              <Trash2 />
              移除本机包
            </button>
          )}
        </>
      ) : (
        <span>拖入 ZIP、.charpack 或角色卡 PNG · 个人包仅存此浏览器，清除网站数据会移除。</span>
      )}
      {busy && <span role="status">正在读取素材…</span>}
      {error && <strong role="alert">{error}</strong>}
    </div>
  );
  const available =
    active?.key.startsWith("local:") ||
    catalog.items.some((p) => "gm:" + p.id === active?.key && p.redistributable);
  return {
    options,
    select,
    active,
    clear,
    drop,
    tools,
    details,
    busy,
    sharing: !!(catalog.sharing && available && active?.pack.manifest.redistributable),
  };
}
export function StylePicker({
  options,
  value,
  onChange,
}: {
  options: Option[];
  value: string;
  onChange: (key: string) => void;
}) {
  if (options.length > 4)
    return (
      <label className="cp-select">
        角色画风
        <select aria-label="角色画风" value={value} onChange={(e) => onChange(e.target.value)}>
          {options.map((o) => (
            <option key={o.key} value={o.key} disabled={o.disabled}>
              {o.name} · {o.note}
            </option>
          ))}
        </select>
      </label>
    );
  return (
    <div className="ws-styles" role="group" aria-label="角色画风">
      {options.map((o) => (
        <button
          key={o.key}
          disabled={o.disabled}
          aria-pressed={value === o.key}
          type="button"
          onClick={() => onChange(o.key)}
        >
          <strong>{o.name}</strong>
          <small>{o.note}</small>
        </button>
      ))}
    </div>
  );
}
export function Share({
  pack,
  sprite,
  name,
  outfit,
  ready,
  digest,
}: {
  pack: Pack;
  sprite: string;
  name: string;
  outfit: Outfit;
  ready: boolean;
  digest?: string;
}) {
  const [open, setOpen] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  async function save(card: boolean) {
    setBusy(true);
    setError("");
    try {
      const { compressPack, shareCard } = await import("./archive");
      const archive = await compressPack(pack, outfit);
      const clean = (name.trim() || pack.manifest.name).replace(/[\\/:*?"<>|]/g, "-");
      const bytes = card ? await shareCard(pack.manifest, sprite, clean, archive) : archive;
      const policy = await getCatalog();
      if (
        !policy.sharing ||
        !pack.manifest.redistributable ||
        (digest && !policy.items.some((p) => p.sha256 === digest && p.redistributable))
      )
        throw Error("此平台或素材包已关闭分享。");
      const a = document.createElement("a");
      const url = URL.createObjectURL(
        new Blob([new Uint8Array(bytes)], { type: card ? "image/png" : "application/zip" }),
      );
      a.href = url;
      a.download = clean + (card ? ".card.png" : ".charpack");
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <button
        className="p-btn"
        type="button"
        disabled={!ready || busy}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <Share2 />
        分享
      </button>
      {open && (
        <div className="cp-share">
          <strong>将导出全部可拆分图层和当前搭配</strong>
          <p>
            请确认有权转发整包。仅本机生成，请用原图或文件发送；聊天软件压缩会丢失数据。收件人直接拖入生成器即可。
          </p>
          {["角色卡 PNG", "备用 .charpack"].map((label, i) => (
            <button
              key={label}
              type="button"
              className="p-btn small"
              disabled={!ready || busy}
              onClick={() => void save(!i)}
            >
              <Download />
              {label}
            </button>
          ))}
          {busy && <p role="status">正在本机压缩…</p>}
          {error && <p role="alert">{error}</p>}
        </div>
      )}
    </>
  );
}
