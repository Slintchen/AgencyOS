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
import { api, del, put, isCurrentSession } from "../../api";
import { useAuth } from "../../Auth";
import logo from "../../assets/run/logo.webp";
import { completeProjectNotice, shelfProjectLimit, uploadShelfProject } from "../studio-lab/backup";
import { prepareCover } from "./cover";
import { displayCover, pruneStoreCovers } from "./storeCovers";
import {
  checkSession,
  download,
  readBook,
  shelfPath as path,
  slugPattern,
  submission,
  withdrawal,
  type Book,
} from "./contribution";
import "./shelf.css";

type Shelf = { items: Book[]; enabled: boolean; limitBytes: number; usedBytes: number };
type Panel = {
  action: "上传剧本" | "更换封面" | "分享到剧本商店" | "剧本详情" | "跨站投稿" | "更新收录";
  book?: Book;
};
const size = (v: number) =>
  v >= 1048576 ? `${+(v / 1048576).toFixed(2)} MiB` : v ? `${Math.ceil(v / 1024)} KiB` : "0 MiB";
const message = (e: unknown) => (e instanceof Error ? e.message : "操作未完成，请稍后重试。");
function Cover({ book, viewer }: { book: Book; viewer?: string }) {
  const [url, setUrl] = useState("");
  const face = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!book.hasCover) return;
    const controller = new AbortController();
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        observer.disconnect();
        void displayCover(viewer, book, controller.signal)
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
  }, [book, viewer]);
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
  const { user, sessionGen } = useAuth();
  const viewer = personal ? undefined : user?.id;
  const [data, set] = useState<Shelf>();
  const [panel, show] = useState<Panel>();
  const [busy, work] = useState(false);
  const [error, fail] = useState("");
  const [loadError, setLoadError] = useState("");
  const [notice, note] = useState("");
  const [search, filter] = useState("");
  const [version, reload] = useState(0);
  // Keep an open detail panel pinned to the edition the reader reviewed.
  useEffect(() => {
    if (personal) return;
    const refresh = () => {
      if (!document.hidden) reload((v) => v + 1);
    };
    const timer = window.setInterval(refresh, 5 * 60_000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [personal]);
  useEffect(() => {
    const controller = new AbortController();
    void api<Shelf>(personal ? "/bookshelf" : "/scenario-store", {
      cache: "no-store",
      signal: controller.signal,
    })
      .then((r) => {
        if (!controller.signal.aborted && isCurrentSession(sessionGen)) {
          setLoadError("");
          if (viewer) void pruneStoreCovers(viewer, r.items).catch(() => {});
          // Unchanged covers can be large. Preserve their objects across polls.
          set((previous) => {
            if (!previous || personal) return r;
            const byId = new Map(previous.items.map((b) => [b.id, b]));
            return {
              ...r,
              items: r.items.map((b) => {
                const old = byId.get(b.id);
                return old &&
                  old.source === b.source &&
                  (b.repository
                    ? old.repository?.revision === b.repository.revision
                    : old.updatedAt === b.updatedAt && old.hasCover === b.hasCover)
                  ? old
                  : b;
              }),
            };
          });
        }
      })
      .catch((e) => {
        if (!controller.signal.aborted && isCurrentSession(sessionGen)) setLoadError(message(e));
      });
    return () => controller.abort();
  }, [personal, version, sessionGen, viewer]);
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
    if (busy || !isCurrentSession(sessionGen)) return;
    work(true);
    fail("");
    note("");
    try {
      const text = await task();
      if (text && isCurrentSession(sessionGen)) {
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
    if ((panel?.action === "跨站投稿" || panel?.action === "更新收录") && selected) {
      const slug =
        panel.action === "更新收录" ? String(form.get("slug") ?? "").trim() : selected.id;
      await submission(selected, slug, sessionGen);
      return `已导出投稿包（收录编号 ${slug}）。请交给仓库维护者审核，尚未发送。`;
    }
    if (panel?.action === "分享到剧本商店" && selected) {
      await put(path(selected) + "/sharing", {
        ...Object.fromEntries(form),
        shared: true,
        consent: true,
        completed: true,
      });
      return "已上架，本站用户现在可以下载完整工程。";
    }
    const cover = await prepareCover(form.get("cover") as File);
    checkSession(sessionGen);
    if (selected) {
      await put(path(selected) + "/cover", { cover });
      return "封面已更新。";
    }
    const file = form.get("project") as File;
    if (!file?.size || file.size > shelfProjectLimit)
      throw Error("请选择不超过 100 MiB 的完整工程。");
    const raw = await file.text();
    checkSession(sessionGen);
    await uploadShelfProject(raw, cover);
    filter("");
    return "已加入个人书架，当前仅自己可见。";
  }
  const items = data?.items.filter((b) =>
    [b.title, b.publication?.author, b.publication?.summary, b.repository?.slug]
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
              : `下载前请留意剧透。${completeProjectNotice}`}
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
            已用 {size(data.usedBytes)} / {size(data.limitBytes)} · 剩余{" "}
            {size(Math.max(0, data.limitBytes - data.usedBytes))}
          </span>
          {data.usedBytes > data.limitBytes && <span>已超额，请先释放空间。</span>}
        </div>
      )}
      {personal && data && !data.enabled && (
        <p className="p-alert info">平台 GM 尚未开启云存储。你仍可使用本机工作室和浏览剧本商店。</p>
      )}
      <details className="shelf-guide">
        <summary>免费分享 · 怎样投稿、更新或下架？</summary>
        <ol>
          <li>在个人书架确认完成并授权后，作品才会出现在本站。撤回只停止本站后续下载。</li>
          <li>在「管理」中导出投稿包，另交给独立仓库维护者审核。只导出文件，不会自动上传。</li>
          <li>更新时，先将新版加入书架并分享，再选「更新收录」，填写旧版详情里的收录编号。</li>
          <li>
            申请跨站下架：打开收录作品详情，下载申请并补充权利证明后交维护者。各站更新副本后生效，不删除
            Git 历史或已下载的副本。
          </li>
        </ol>
      </details>
      {(!personal || !!data?.enabled || !!search) && (
        <div className="shelf-row shelf-tools">
          <label>
            <Search size={17} />
            <input
              aria-label="搜索剧本"
              placeholder={personal ? "搜索剧本、作者或简介" : "搜索剧本、作者或收录编号"}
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
      {(error || loadError) && !panel && (
        <p className="p-alert error" role="alert">
          {error || loadError}
        </p>
      )}
      {notice && (
        <p className="p-alert ok" role="status">
          {notice}
        </p>
      )}
      {!data && !error && !loadError && <p>正在读取剧本…</p>}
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
              <article className="shelf-item" key={b.id + (b.repository?.revision ?? b.updatedAt)}>
                <button className="book-face" onClick={() => open("剧本详情", b)}>
                  <Cover book={b} viewer={viewer} />
                  <strong title={b.title}>{b.title}</strong>
                </button>
                <small title={personal ? undefined : b.publication?.author}>
                  {personal ? (b.publication ? "已分享" : "仅自己可见") : b.publication?.author} ·{" "}
                  {b.chapters} 章 · {size(b.bytes)}
                </small>
                {!personal && (
                  <>
                    <small title={b.publication?.license}>
                      {b.source === "repository" ? "仓库收录" : "本站分享"} ·{" "}
                      {b.publication?.license}
                    </small>
                    <p>{b.publication?.summary}</p>
                  </>
                )}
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
                            new Blob([await readBook(b, sessionGen)], { type: "application/json" }),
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
        <Dialog key={panel.action} title={panel.action} close={close} busy={busy}>
          {panel.action === "剧本详情" && selected ? (
            <>
              <div className="shelf-info">
                <Cover book={selected} viewer={viewer} />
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
              {selected.repository && (
                <div className="shelf-repository">
                  收录编号：<code>{selected.repository.slug}</code>
                  <br />
                  版本：<code>{selected.repository.revision.slice(0, 12)}</code> · 本站副本{" "}
                  {new Date(selected.updatedAt).toLocaleDateString("zh-CN")}
                  <br />
                  本站撤回与仓库下架相互独立。下架需维护者审核，其他站点更新后才生效，无法收回副本。
                </div>
              )}
              <p>{completeProjectNotice} 含地图源稿或规则适配时请用新版工作室打开。</p>
              <fieldset disabled={busy} className="shelf-actions">
                <button
                  className="p-btn primary"
                  onClick={() =>
                    void run(async () => {
                      const { parseDraft, saveLocal, remember, verifyDraftMaps } =
                        await import("../studio-lab/local");
                      const d = parseDraft(await readBook(selected, sessionGen));
                      await verifyDraftMaps(d);
                      checkSession(sessionGen);
                      await saveLocal(d, 0, true);
                      checkSession(sessionGen);
                      remember(d.id, { chapterId: d.chapters[0].id });
                      window.location.assign("/studio-lab.html");
                      return "";
                    })
                  }
                >
                  {personal ? "下载并导入工作室" : "在工作室打开副本"}
                </button>
                <button
                  className="p-btn"
                  onClick={() =>
                    void run(async () => {
                      download(
                        selected.title + ".agency-studio.json",
                        new Blob([await readBook(selected, sessionGen)], {
                          type: "application/json",
                        }),
                      );
                      return "已下载完整工程。";
                    })
                  }
                >
                  下载工程
                </button>
                {!personal && selected.repository && (
                  <button
                    className="p-btn"
                    onClick={() => {
                      withdrawal(selected);
                      close();
                      note(
                        "申请文本已下载，不含剧本。请补充权利证明并交给仓库维护者；没有自动发送或下架。",
                      );
                    }}
                  >
                    下载下架申请
                  </button>
                )}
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
                      <button className="p-btn" onClick={() => open("跨站投稿", selected)}>
                        导出 GitHub 投稿包
                      </button>
                      <button className="p-btn" onClick={() => open("更新收录", selected)}>
                        更新收录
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
                {(panel.action === "跨站投稿" || panel.action === "更新收录") &&
                selected?.publication ? (
                  <>
                    <strong>
                      《{selected.title}》 · {selected.publication.author}
                    </strong>
                    <p>许可：{selected.publication.license}</p>
                    <p>简介：{selected.publication.summary}</p>
                    {panel.action === "更新收录" ? (
                      <>
                        <label>
                          原收录编号
                          <input
                            className="p-input"
                            name="slug"
                            required
                            maxLength={64}
                            pattern={slugPattern}
                            placeholder="见旧版详情，小写字母、数字或短横线"
                          />
                        </label>
                        <p>
                          维护者核验后按原编号替换整个目录。
                          {!selected.hasCover && "新版无封面，替换时须移除旧封面。"}
                          需要保留旧版时请改用新投稿。
                        </p>
                      </>
                    ) : (
                      <p>
                        新收录编号：<code>{selected.id}</code>。已收录过这本书？请改用「更新收录」。
                      </p>
                    )}
                    <p className="p-alert warn">
                      {completeProjectNotice}{" "}
                      审核收录后，其他站点也可下载。撤回本站分享不会让仓库下架。
                    </p>
                    <label>
                      <input type="checkbox" required />{" "}
                      我有权按上述许可分发完整作品，并同意跨站收录。
                    </label>
                    <button className="p-btn primary">确认导出投稿包</button>
                  </>
                ) : panel.action === "分享到剧本商店" ? (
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
                      本站所有登录用户都可以下载。{completeProjectNotice}
                      撤回后无法收回已下载的副本。GitHub 收录另需导出投稿包。
                    </p>
                    <label>
                      <input type="checkbox" required /> 我已完成此剧本，确认有权分享全部内容。
                    </label>
                    <button className="p-btn primary">确认分享</button>
                  </>
                ) : (
                  <>
                    {!selected && (
                      <>
                        <p>{completeProjectNotice}上传后仅自己可见，分享需另行确认。</p>
                        <label>
                          完整剧本工程（UTF-8，最多 100 MiB，封面另计配额）
                          <input name="project" type="file" accept=".json" required />
                        </label>
                      </>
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
  const { sessionGen } = useAuth();
  return <Collection key={sessionGen} personal />;
}
export default function StorePage() {
  const { sessionGen } = useAuth();
  return <Collection key={sessionGen} />;
}
