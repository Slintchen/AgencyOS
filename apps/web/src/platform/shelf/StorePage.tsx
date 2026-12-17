import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import {
  BookOpen,
  CloudUpload,
  Download,
  LibraryBig,
  Search,
  Share2,
  X,
  RefreshCw,
  ImagePlus,
} from "lucide-react";
import { api, del, post, put } from "../../api";
import { useAuth } from "../../Auth";
import logo from "../../assets/run/logo.webp";
import "./shelf.css";

type Publication = { author: string; summary: string; license: string };
type Book = {
  id: string;
  title: string;
  source: "repository" | "community";
  chapters: number;
  bytes: number;
  hasCover: boolean;
  publication: Publication | null;
  updatedAt: string;
};
type Shelf = { items: Book[]; enabled: boolean; limitBytes: number; usedBytes: number };
type Panel = { action: "上传剧本" | "更换封面" | "分享到剧本商店" | "剧本详情"; book?: Book };
const path = (b: Book) => `/bookshelf/${b.id}`;
const size = (v: number) =>
  v >= 1048576 ? `${+(v / 1048576).toFixed(2)} MiB` : v ? `${Math.ceil(v / 1024)} KiB` : "0 MiB";
const message = (e: unknown) => (e instanceof Error ? e.message : "操作未完成，请稍后重试。");
async function image(file: File) {
  if (!file.size) return null;
  if (!["image/png", "image/webp", "image/jpeg"].includes(file.type))
    throw Error("请选择 PNG、JPEG 或 WebP 图片。");
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 900 / bitmap.width, 1200 / bitmap.height);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const png = canvas.toDataURL("image/png").split(",")[1];
  if (png.length > 2796204) throw Error("处理后封面仍超过 2 MiB，请换一张较小的图片。");
  return png;
}
async function readBook(b: Book) {
  return (await api<{ payload: string }>(path(b), { cache: "no-store" })).payload;
}
async function readCover(b: Book, signal?: AbortSignal) {
  return (await api<{ cover: string | null }>(path(b) + "/cover", { signal, cache: "no-store" }))
    .cover;
}
function download(name: string, data: Blob) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(data);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
async function submission(b: Book) {
  const { zipSync, strToU8 } = await import("fflate");
  const folder = `scenarios/${b.id}/`;
  const files: Record<string, Uint8Array> = {
    [folder + "manifest.json"]: strToU8(JSON.stringify({ format: 1, ...b.publication }, null, 2)),
    [folder + "project.json"]: strToU8(await readBook(b)),
  };
  if (b.hasCover) {
    const cover = await readCover(b);
    if (cover) files[folder + "cover.png"] = Uint8Array.from(atob(cover), (c) => c.charCodeAt(0));
  }
  download(
    `${b.title}-投稿.zip`,
    new Blob([new Uint8Array(zipSync(files, { level: 1 }))], { type: "application/zip" }),
  );
}
function Cover({ book }: { book: Book }) {
  const [url, setUrl] = useState("");
  const face = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!book.hasCover) return;
    const controller = new AbortController();
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        observer.disconnect();
        void readCover(book, controller.signal)
          .then((png) => {
            if (png && !controller.signal.aborted) setUrl("data:image/png;base64," + png);
          })
          .catch(() => {});
      },
      { rootMargin: "280px" },
    );
    observer.observe(face.current!);
    return () => {
      observer.disconnect();
      controller.abort();
    };
  }, [book]);
  return (
    <span ref={face} className={"shelf-cover" + (url ? "" : " blank")}>
      <img
        src={url || logo}
        alt={url ? "剧本封面" : "AgencyOS 默认封面"}
        onError={() => setUrl("")}
      />
    </span>
  );
}
function Dialog({
  children,
  close,
  title,
  busy,
}: {
  children: ReactNode;
  close: () => void;
  title: string;
  busy: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      className="shelf-dialog"
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
    >
      <div className="shelf-row">
        <h2>{title}</h2>
        <button className="p-btn ghost" aria-label="关闭" disabled={busy} onClick={close}>
          <X size={18} />
        </button>
      </div>
      {children}
    </dialog>
  );
}
function Collection({ personal = false }: { personal?: boolean }) {
  const { user } = useAuth();
  const [data, set] = useState<Shelf>();
  const [panel, show] = useState<Panel>();
  const [busy, work] = useState(false);
  const [error, fail] = useState("");
  const [notice, note] = useState("");
  const [search, filter] = useState("");
  const [version, reload] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void api<Shelf>(personal ? "/bookshelf" : "/scenario-store", {
      cache: "no-store",
      signal: controller.signal,
    })
      .then((r) => {
        if (!controller.signal.aborted) set(r);
      })
      .catch((e) => {
        if (!controller.signal.aborted) fail(message(e));
      });
    return () => controller.abort();
  }, [personal, version]);
  const selected = panel?.book;
  const close = () => {
    show(undefined);
    fail("");
  };
  const open = (action: Panel["action"], book?: Book) => {
    fail("");
    note("");
    show({ action, book });
  };
  async function run(task: () => Promise<string>) {
    work(true);
    fail("");
    note("");
    try {
      const text = await task();
      if (text) {
        note(text);
        close();
        reload((v) => v + 1);
      }
    } catch (e) {
      fail(message(e));
    } finally {
      work(false);
    }
  }
  async function submit(form: FormData) {
    if (panel?.action === "分享到剧本商店" && selected) {
      await put(path(selected) + "/sharing", {
        ...Object.fromEntries(form),
        shared: true,
        consent: true,
        completed: true,
      });
      return "已上架，本站用户现在可以下载完整工程。";
    }
    const cover = await image(form.get("cover") as File);
    if (selected) {
      await put(path(selected) + "/cover", { cover });
      return "封面已更新。";
    }
    const file = form.get("project") as File;
    if (!file?.size || file.size > 100 * 1048576) throw Error("请选择不超过 100 MiB 的完整工程。");
    await post("/bookshelf", { payload: await file.text(), cover });
    filter("");
    return "已加入个人书架，当前仅自己可见。";
  }
  const items = data?.items.filter((b) =>
    [b.title, b.publication?.author, b.publication?.summary]
      .join(" ")
      .toLowerCase()
      .includes(search.trim().toLowerCase()),
  );
  return (
    <section className={"book-shelf " + (personal ? "mine" : "store")}>
      <div className="shelf-row shelf-head">
        <div>
          {personal ? (
            <h2>
              <LibraryBig />
              剧本书架
            </h2>
          ) : (
            <h1>剧本商店</h1>
          )}
          <p>
            {personal
              ? "收藏完整工程和封面。上传后默认仅自己可见。"
              : "免费共享的完整剧本，包含主持笔记和剧情秘密。"}
          </p>
        </div>
        <div className="p-actions">
          {personal ? (
            <>
              <Link className="p-btn" to="/workspace/store">
                剧本商店
              </Link>
              <button
                disabled={!data?.enabled}
                className="p-btn primary"
                onClick={() => open("上传剧本")}
              >
                <CloudUpload size={16} />
                上传剧本
              </button>
            </>
          ) : (
            <>
              <Link className="p-btn" to="/workspace/profile">
                <LibraryBig size={16} />
                我的书架
              </Link>
              <a className="p-btn primary" href="/studio-lab.html">
                <BookOpen size={16} />
                剧本工作室
              </a>
            </>
          )}
        </div>
      </div>
      {personal && data && (
        <div className="shelf-space">
          <progress
            max={data.limitBytes}
            value={Math.min(data.usedBytes, data.limitBytes)}
            aria-label="书架空间"
          />
          <span>
            已用 {size(data.usedBytes)} / {size(data.limitBytes)}
          </span>
          {data.usedBytes > data.limitBytes && <span>已超额，请先释放空间。</span>}
        </div>
      )}
      {personal && data && !data.enabled && (
        <p className="p-alert info">平台 GM 尚未开启云存储。你仍可使用本机工作室和浏览剧本商店。</p>
      )}
      {(!personal || (data?.items.length ?? 0) > 4 || !!search) && (
        <div className="shelf-row shelf-tools">
          <label>
            <Search size={17} />
            <input
              aria-label="搜索剧本"
              placeholder="搜索剧本、作者或简介"
              value={search}
              onChange={(e) => filter(e.target.value)}
            />
          </label>
          <button
            className="p-btn"
            onClick={() => {
              fail("");
              reload((v) => v + 1);
            }}
          >
            <RefreshCw size={15} />
            刷新
          </button>
        </div>
      )}
      {error && !panel && (
        <p className="p-alert error" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="p-alert ok" role="status">
          {notice}
        </p>
      )}
      {!data && !error && <p>正在读取剧本…</p>}
      {items && (!personal || data?.enabled) && (
        <>
          <div className="shelf-rule">
            <b>{personal ? "我的剧本" : "全部剧本"}</b>
            <span>{items.length} 本</span>
          </div>
          {!items.length && (
            <p>
              {search
                ? "没有匹配的作品。"
                : personal
                  ? "书架还是空的。从工作室导出完整工程，或直接在工作室上传。"
                  : "暂无共享剧本。"}
            </p>
          )}
          <div className="shelf-grid">
            {items.map((b) => (
              <article className="shelf-item" key={b.id + b.updatedAt}>
                <button className="book-face" onClick={() => open("剧本详情", b)}>
                  <Cover book={b} />
                  <strong>{b.title}</strong>
                </button>
                <small>
                  {personal ? (b.publication ? "已分享" : "仅自己可见") : b.publication?.author} ·{" "}
                  {b.chapters} 章 · {size(b.bytes)}
                </small>
                {!personal && <p>{b.publication?.summary}</p>}
                <div className="shelf-actions">
                  <button className="p-btn small" onClick={() => open("剧本详情", b)}>
                    {personal ? "管理" : "查看剧本"}
                  </button>
                  {personal && !b.publication ? (
                    <button
                      className="p-btn small primary"
                      onClick={() => open("分享到剧本商店", b)}
                    >
                      <Share2 size={14} />
                      分享
                    </button>
                  ) : (
                    <button
                      className="p-btn small primary"
                      disabled={busy}
                      onClick={() =>
                        void run(async () => {
                          download(
                            b.title + ".agency-studio.json",
                            new Blob([await readBook(b)], { type: "application/json" }),
                          );
                          return "已下载完整工程。";
                        })
                      }
                    >
                      <Download size={14} />
                      下载
                    </button>
                  )}
                </div>
              </article>
            ))}
          </div>
        </>
      )}
      {panel && (
        <Dialog title={panel.action} close={close} busy={busy}>
          {panel.action === "剧本详情" && selected ? (
            <>
              <div className="shelf-info">
                <Cover book={selected} />
                <div>
                  <h3>{selected.title}</h3>
                  <small>
                    {selected.chapters} 章 · {size(selected.bytes)}
                  </small>
                  {selected.publication && (
                    <>
                      <p>
                        {selected.publication.author} · {selected.publication.license}
                      </p>
                      <p>{selected.publication.summary}</p>
                    </>
                  )}
                  <p>
                    {selected.source === "repository"
                      ? "GitHub 收录"
                      : selected.publication
                        ? "本站分享"
                        : "仅自己可见"}
                  </p>
                </div>
              </div>
              <fieldset disabled={busy} className="shelf-actions">
                <button
                  className="p-btn primary"
                  onClick={() =>
                    void run(async () => {
                      const { parseDraft, saveLocal } = await import("../studio-lab/local");
                      const d = parseDraft(await readBook(selected));
                      await saveLocal(d, 0, true);
                      window.location.assign("/studio-lab.html");
                      return "";
                    })
                  }
                >
                  在工作室打开副本
                </button>
                <button
                  className="p-btn"
                  onClick={() =>
                    void run(async () => {
                      download(
                        selected.title + ".agency-studio.json",
                        new Blob([await readBook(selected)], { type: "application/json" }),
                      );
                      return "已下载完整工程。";
                    })
                  }
                >
                  下载工程
                </button>
                {personal &&
                  (!selected.publication ? (
                    <>
                      <button className="p-btn" onClick={() => open("更换封面", selected)}>
                        <ImagePlus size={15} />
                        更换封面
                      </button>
                      <button className="p-btn" onClick={() => open("分享到剧本商店", selected)}>
                        分享到剧本商店
                      </button>
                      <button
                        className="p-btn danger"
                        onClick={() => {
                          if (
                            confirm(`删除书架中的《${selected.title}》和封面？本机工程不受影响。`)
                          )
                            void run(async () => {
                              await del(path(selected));
                              return "已删除并释放空间。";
                            });
                        }}
                      >
                        删除
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        className="p-btn"
                        onClick={() =>
                          void run(async () => {
                            await submission(selected);
                            return "投稿包已导出，请交给商店仓库维护者审核收录。";
                          })
                        }
                      >
                        导出 GitHub 投稿包
                      </button>
                      <button
                        className="p-btn danger"
                        onClick={() => {
                          if (confirm("撤回本站分享？已下载的副本和独立仓库收录不受影响。"))
                            void run(async () => {
                              await put(path(selected) + "/sharing", { shared: false });
                              return "分享已撤回。";
                            });
                        }}
                      >
                        撤回分享
                      </button>
                    </>
                  ))}
              </fieldset>
            </>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const form = new FormData(e.currentTarget);
                void run(() => submit(form));
              }}
            >
              <fieldset disabled={busy}>
                {panel.action === "分享到剧本商店" ? (
                  <>
                    <strong>{selected?.title}</strong>
                    <label>
                      作者署名
                      <input
                        name="author"
                        required
                        className="p-input"
                        maxLength={80}
                        defaultValue={user?.displayName}
                      />
                    </label>
                    <label>
                      简介
                      <textarea className="p-textarea" name="summary" required maxLength={500} />
                    </label>
                    <label>
                      分发许可或授权说明
                      <input
                        className="p-input"
                        name="license"
                        required
                        maxLength={200}
                        placeholder="说明其他主持可以如何使用、修改和分享"
                      />
                    </label>
                    <p className="p-alert warn">
                      本站所有登录用户都可以下载完整工程，包括主持笔记、隐藏线索和全部素材。撤回后无法收回已下载的副本。GitHub
                      收录另需导出投稿包。
                    </p>
                    <label>
                      <input type="checkbox" required /> 我已完成此剧本，确认有权分享全部内容。
                    </label>
                    <button className="p-btn primary">确认分享</button>
                  </>
                ) : (
                  <>
                    {!selected && (
                      <label>
                        完整剧本工程
                        <input name="project" type="file" accept=".json" required />
                      </label>
                    )}
                    <label>
                      封面{!selected && "（可选）"}
                      <input
                        name="cover"
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        required={!!selected}
                      />
                    </label>
                    <p>建议使用 3:4 竖图。封面压缩后最大 2 MiB，无封面时居中显示 AgencyOS 标志。</p>
                    <button className="p-btn primary">{selected ? "保存封面" : "加入书架"}</button>
                    {selected?.hasCover && (
                      <button
                        className="p-btn"
                        type="button"
                        onClick={() =>
                          void run(async () => {
                            await put(path(selected) + "/cover", { cover: null });
                            return "已恢复默认封面。";
                          })
                        }
                      >
                        恢复默认封面
                      </button>
                    )}
                  </>
                )}
              </fieldset>
            </form>
          )}
          {error && (
            <p role="alert" className="p-alert error">
              {error}
            </p>
          )}
          {busy && <p role="status">正在处理…</p>}
        </Dialog>
      )}
    </section>
  );
}
export function Bookshelf() {
  return <Collection personal />;
}
export default function StorePage() {
  return <Collection />;
}
