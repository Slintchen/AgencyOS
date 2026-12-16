import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  Check,
  FileText,
  Search,
  ShieldCheck,
  X,
} from "lucide-react";
import { AgencyIcon } from "./agency/AgencyIcon";
import { useEmployee } from "./Company";
import { canReadModuleGmMaterial, isPlatformGm } from "./platform/permissions";
import { Loading, Notice } from "./ui";
import { taApi } from "./api";
import "./archives.css";

type ArchivePreview = {
  id: string;
  title: string;
  category: string;
  categoryLabel: string;
  path: string[];
  source: "yuque" | "legacy";
  visibility: "public" | "authorized" | "gm";
  code: string | null;
  recommendedAfterFirstMission: boolean;
  excerpt?: string;
};
type ArchiveDocument = ArchivePreview & {
  markdown: string;
  headings: string[];
  sourceInfo: {
    title: string;
    url: string;
    capturedAt: string;
    sha256: string;
    sourceId: string;
    sourceCommit?: string;
  };
};
type ArchivePage = {
  items: ArchivePreview[];
  total: number;
  offset: number;
  limit: number;
  categories: { id: string; label: string; count: number }[];
  source: { title: string; url: string; capturedAt: string };
};
type SearchItem = ArchivePreview & { heading: string; excerpt: string; matchedTerms: string[] };
type SearchPage = { items: SearchItem[]; total: number; query: string; limit: number };

function useDebounced(value: string, delay = 250) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}
function ArchiveBadge({ item }: { item: ArchivePreview }) {
  return (
    <span className={`archive-badge ${item.visibility}`}>
      {item.visibility === "authorized" ? (
        <>
          <Check size={11} />
          个人已授权
        </>
      ) : item.visibility === "gm" ? (
        <>
          <ShieldCheck size={11} />
          管理层资料
        </>
      ) : (
        <>公开阅读</>
      )}
    </span>
  );
}
function NoResults({ children }: { children: ReactNode }) {
  return (
    <div className="archive-empty">
      <Search size={25} strokeWidth={1.2} />
      <h3>没有找到匹配档案</h3>
      <p>{children}</p>
    </div>
  );
}
function Highlight({ text, terms }: { text: string; terms: string[] }) {
  const usable = [...new Set(terms.filter(Boolean))].sort((a, b) => b.length - a.length);
  if (!usable.length) return <>{text}</>;
  const expression = new RegExp(
    `(${usable.map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`,
    "gi",
  );
  const lower = new Set(usable.map((s) => s.toLocaleLowerCase()));
  return (
    <>
      {text
        .split(expression)
        .map((part, index) =>
          lower.has(part.toLocaleLowerCase()) ? <mark key={index}>{part}</mark> : part,
        )}
    </>
  );
}
function sourceLink(href: string | undefined, base: string) {
  if (!href) return undefined;
  try {
    const url = new URL(href, base);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : undefined;
  } catch {
    return undefined;
  }
}
function ArchiveImage({
  src,
  alt,
  source,
}: {
  src: string | undefined;
  alt: string | undefined;
  source: string;
}) {
  const url = sourceLink(src, source);
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [url]);
  return url && !failed ? (
    <img
      src={url}
      alt={alt || "原文插图"}
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
    />
  ) : (
    <span className="archive-source-note archive-image-unavailable">
      原站插图暂时无法加载。
      <a href={source} target="_blank" rel="noopener noreferrer">
        前往来源页面查看原图
      </a>
    </span>
  );
}

export function ArchiveReader({
  id,
  compact = false,
  onBack,
}: {
  id: string;
  compact?: boolean;
  onBack?: () => void;
}) {
  const [doc, setDoc] = useState<ArchiveDocument | null>(null);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const content = useRef<HTMLElement>(null);
  useEffect(() => {
    let live = true;
    setDoc(null);
    setError("");
    taApi<ArchiveDocument>(`/archives/${encodeURIComponent(id)}`)
      .then((data) => {
        if (live) setDoc(data);
      })
      .catch((failure) => {
        if (live) setError((failure as Error).message);
      });
    return () => {
      live = false;
    };
  }, [id, revision]);
  useEffect(() => {
    if (doc) content.current?.scrollTo({ top: 0 });
  }, [doc?.id]);
  if (error)
    return (
      <div className="archive-reader-state">
        {onBack && (
          <button className="archive-back" onClick={onBack}>
            <ArrowLeft size={14} />
            返回搜索结果
          </button>
        )}
        <Notice>
          {error}
          <button className="inline-action" onClick={() => setRevision((n) => n + 1)}>
            重试
          </button>
        </Notice>
      </div>
    );
  if (!doc)
    return (
      <div className="archive-reader-state">
        <Loading label="正在调阅档案…" />
      </div>
    );
  return (
    <article
      ref={content}
      className={`archive-reader ${compact ? "compact" : ""}`}
      aria-label={`档案正文：${doc.title}`}
    >
      {onBack && (
        <button className="archive-back" onClick={onBack}>
          <ArrowLeft size={14} />
          返回搜索结果
        </button>
      )}
      <header className="archive-reader-header">
        <div className="archive-reader-meta">
          <span>
            {doc.id}
            {doc.code ? ` / ${doc.code}` : ""}
          </span>
          <ArchiveBadge item={doc} />
        </div>
        <h2>{doc.title}</h2>
        <p>{doc.path.filter((p) => p !== "三角机构").join(" / ")}</p>
        {doc.source === "legacy" && (
          <div className="archive-source-note">
            补充资料 · 旧译。对应内容如有新版译文，以小侠语雀译本为准。
          </div>
        )}
        {doc.recommendedAfterFirstMission && (
          <div className="archive-source-note">原译本建议：进行过一次游戏后再阅读本篇。</div>
        )}
      </header>
      <div className="archive-prose">
        <Markdown
          remarkPlugins={[remarkGfm]}
          skipHtml
          disallowedElements={["iframe", "object", "script", "style"]}
          components={{
            a: ({ href, children }) => {
              const url = sourceLink(href, doc.sourceInfo.url);
              return url ? (
                <a href={url} target="_blank" rel="noopener noreferrer">
                  {children}
                  <ArrowUpRight size={11} />
                </a>
              ) : (
                <span>{children}</span>
              );
            },
            img: ({ src, alt }) => (
              <ArchiveImage
                src={typeof src === "string" ? src : undefined}
                alt={alt}
                source={doc.sourceInfo.url}
              />
            ),
            table: ({ children }) => (
              <div
                className="archive-table"
                tabIndex={0}
                role="region"
                aria-label="规则表格，可横向滚动"
              >
                <table>{children}</table>
              </div>
            ),
          }}
        >
          {doc.markdown}
        </Markdown>
      </div>
      <footer className="archive-source">
        <span>来源与版本</span>
        <b>{doc.sourceInfo.title}</b>
        <p>
          {doc.sourceInfo.sourceId}
          {doc.sourceInfo.sourceCommit ? ` · ${doc.sourceInfo.sourceCommit.slice(0, 7)}` : ""}
          {doc.sourceInfo.capturedAt
            ? ` · 收录于 ${new Date(doc.sourceInfo.capturedAt).toLocaleDateString("zh-CN")}`
            : ""}
        </p>
        <a href={doc.sourceInfo.url} target="_blank" rel="noopener noreferrer">
          查阅来源页面
          <ArrowUpRight size={13} />
        </a>
      </footer>
    </article>
  );
}

export function Archives() {
  const { user } = useEmployee();
  const gm = canReadModuleGmMaterial(user, "ta");
  const [params, setParams] = useSearchParams();
  const [query, setQuery] = useState(params.get("q") ?? "");
  const q = useDebounced(query.trim());
  const [category, setCategory] = useState("");
  const [offset, setOffset] = useState(0);
  const [page, setPage] = useState<ArchivePage | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  const selected = params.get("id") ?? "";
  const pageSize = 20;
  const reading = useRef<HTMLElement>(null);
  useEffect(() => {
    setOffset(0);
  }, [q, category]);
  useEffect(() => {
    if (selected && window.matchMedia("(max-width:600px)").matches)
      reading.current?.scrollIntoView({ block: "start" });
  }, [selected]);
  useEffect(() => {
    let live = true;
    setLoading(true);
    setError("");
    const queryParams = new URLSearchParams({
      q,
      category,
      offset: String(offset),
      limit: String(pageSize),
    });
    taApi<ArchivePage>(`/archives?${queryParams}`)
      .then((data) => {
        if (live) setPage(data);
      })
      .catch((failure) => {
        if (live) setError((failure as Error).message);
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [q, category, offset, revision]);
  function open(id: string) {
    setParams((current) => {
      const next = new URLSearchParams(current);
      next.set("id", id);
      if (q) next.set("q", q);
      else next.delete("q");
      return next;
    });
  }
  function clearReader() {
    setParams((current) => {
      const next = new URLSearchParams(current);
      next.delete("id");
      return next;
    });
  }
  function changeQuery(value: string) {
    setQuery(value);
    setOffset(0);
    if (selected) clearReader();
  }
  const categories = page?.categories ?? [];
  return (
    <div className="archives-page">
      <div className="archives-heading">
        <div>
          <span className="eyebrow">{gm ? "全部档案" : "员工可阅"}</span>
          <h1>{gm ? "全部档案" : "公开档案"}</h1>
          <p>
            {gm
              ? "规则、管理层资料与任务档案，在此分类保存。"
              : "公开规则与您已获阅读许可的档案，可在此随时查阅。"}
          </p>
        </div>
        <span className="archives-stamp" aria-hidden="true">
          <AgencyIcon name="manual" size={44} />
        </span>
      </div>
      <div className="archives-search-bar">
        <label className="archives-search">
          <Search size={18} />
          <input
            aria-label="搜索档案"
            value={query}
            maxLength={100}
            onChange={(e) => changeQuery(e.target.value)}
            placeholder="搜索规则、术语或文档代码…"
          />
          {query && (
            <button type="button" aria-label="清空档案搜索" onClick={() => changeQuery("")}>
              <X size={15} />
            </button>
          )}
        </label>
        <span>支持关键词、近似词与旧译名</span>
      </div>
      <div className={`archives-layout ${selected ? "has-selection" : ""}`}>
        <aside className="archives-directory" aria-label="档案目录">
          <div className="archives-categories">
            <label>
              档案分类
              <select
                value={category}
                onChange={(e) => {
                  setCategory(e.target.value);
                  setOffset(0);
                  if (selected) clearReader();
                }}
              >
                <option value="">全部可读分类</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label} · {c.count}
                  </option>
                ))}
              </select>
            </label>
            <span aria-live="polite">
              {loading ? "正在检索…" : `${page?.total ?? 0} 份可读档案`}
            </span>
          </div>
          {error ? (
            <div className="archive-list-error">
              <Notice>
                {error}
                <button className="inline-action" onClick={() => setRevision((n) => n + 1)}>
                  重试
                </button>
              </Notice>
            </div>
          ) : loading ? (
            <Loading label="正在整理档案目录…" />
          ) : page?.items.length ? (
            <nav className="archive-list" aria-label="可读档案列表">
              {page.items.map((item) => (
                <button
                  className={`archive-list-item ${selected === item.id ? "selected" : ""}`}
                  key={item.id}
                  onClick={() => open(item.id)}
                >
                  <span className="archive-list-meta">
                    <small>
                      {item.id}
                      {item.code ? ` · ${item.code}` : ""}
                    </small>
                    <span>{item.categoryLabel}</span>
                  </span>
                  <h2>{item.title}</h2>
                  {item.excerpt && <p>{item.excerpt}</p>}
                  <span className="archive-list-bottom">
                    <ArchiveBadge item={item} />
                    {item.source === "legacy" ? (
                      <small>旧译补充</small>
                    ) : item.recommendedAfterFirstMission ? (
                      <small>建议首次任务后阅读</small>
                    ) : (
                      <BookOpen size={14} />
                    )}
                  </span>
                </button>
              ))}
            </nav>
          ) : (
            <NoResults>可以缩短关键词、更换分类，或尝试规则的其他称呼。</NoResults>
          )}
          {!!page?.total && !loading && !error && (
            <div className="archives-pagination">
              <button
                className="icon-button"
                aria-label="上一页档案"
                disabled={offset === 0}
                onClick={() => setOffset((n) => Math.max(0, n - pageSize))}
              >
                <ArrowLeft size={16} />
              </button>
              <span>
                {Math.floor(offset / pageSize) + 1} / {Math.ceil(page.total / pageSize)}
              </span>
              <button
                className="icon-button"
                aria-label="下一页档案"
                disabled={offset + pageSize >= page.total}
                onClick={() => setOffset((n) => n + pageSize)}
              >
                <ArrowRight size={16} />
              </button>
            </div>
          )}
        </aside>
        <section ref={reading} className="archives-reading" aria-label="档案阅读区">
          {selected ? (
            <ArchiveReader id={selected} onBack={clearReader} />
          ) : (
            <div className="archives-welcome">
              <div className="archives-welcome-mark" aria-hidden="true">
                <AgencyIcon name="dossier" size={84} />
              </div>
              <span className="eyebrow">档案阅读区</span>
              <h2>每一次行动，都有据可查。</h2>
              <p>
                从左侧目录选择档案，或搜索您要查阅的规则。
                <br />
                这里的内容以小侠的语雀译本为首要来源。
              </p>
              <div>
                <FileText size={16} />
                {gm ? "管理层可查阅全部收录档案。" : "仅列出公开或已获授权的档案。"}
              </div>
              {page?.source.url && (
                <a href={page.source.url} target="_blank" rel="noopener noreferrer">
                  打开译本来源
                  <ArrowUpRight size={14} />
                </a>
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

export function QuickRules({ onClose }: { onClose: () => void }) {
  const { user } = useEmployee();
  const gm = canReadModuleGmMaterial(user, "ta");
  const base = isPlatformGm(user) ? "/gm" : "/app";
  const [query, setQuery] = useState("");
  const q = useDebounced(query.trim());
  const [results, setResults] = useState<SearchPage | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [revision, setRevision] = useState(0);
  const [selected, setSelected] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const search = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const node = dialog.current;
    const opener = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    node?.showModal();
    document.body.style.overflow = "hidden";
    search.current?.focus();
    return () => {
      node?.close();
      document.body.style.overflow = overflow;
      opener?.focus();
    };
  }, []);
  useEffect(() => {
    if (!q) {
      setResults(null);
      setError("");
      setLoading(false);
      return;
    }
    let live = true;
    setLoading(true);
    setError("");
    taApi<SearchPage>(`/archives/search?${new URLSearchParams({ q, limit: "12" })}`)
      .then((data) => {
        if (live) setResults(data);
      })
      .catch((failure) => {
        if (live) setError((failure as Error).message);
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [q, revision]);
  function back() {
    setSelected("");
    window.requestAnimationFrame(() => search.current?.focus());
  }
  return (
    <dialog
      ref={dialog}
      className="quick-rules-dialog"
      aria-labelledby="quick-rules-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <header>
        <div>
          <span className="eyebrow">即时调阅</span>
          <h2 id="quick-rules-title">
            <BookOpen size={21} />
            规则速查
          </h2>
        </div>
        <button className="icon-button" aria-label="关闭规则速查" onClick={onClose}>
          <X size={21} />
        </button>
      </header>
      <div className="quick-rules-content">
        {selected ? (
          <ArchiveReader id={selected} compact onBack={back} />
        ) : (
          <>
            <label className="archives-search quick-search">
              <Search size={18} />
              <input
                ref={search}
                aria-label="搜索速查规则"
                value={query}
                maxLength={100}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="例如：QA 改骰、伤害、现实改写…"
              />
              {query && (
                <button aria-label="清空速查搜索" onClick={() => setQuery("")}>
                  <X size={15} />
                </button>
              )}
            </label>
            <p className="quick-search-hint">支持模糊关键词与旧译名，只检索您有权阅读的内容。</p>
            {!q ? (
              <div className="quick-rules-suggestions">
                <h3>常用规则</h3>
                <div>
                  {[
                    "使用四面骰子",
                    "角色素质",
                    "现实改写请求",
                    "三重升华",
                    "伤害",
                    "解决玩家冲突",
                    "混沌",
                  ].map((term) => (
                    <button key={term} onClick={() => setQuery(term)}>
                      {term}
                      <ArrowUpRight size={12} />
                    </button>
                  ))}
                </div>
                <p>调阅不会离开外勤，关闭后可继续交流与掷骰。</p>
              </div>
            ) : error ? (
              <Notice>
                {error}
                <button className="inline-action" onClick={() => setRevision((n) => n + 1)}>
                  重试
                </button>
              </Notice>
            ) : loading ? (
              <Loading label="正在匹配规则…" />
            ) : results?.items.length ? (
              <>
                <div className="quick-results-count">
                  找到 {results.total} 份匹配档案
                  {results.total > results.items.length
                    ? `，显示最相关的 ${results.items.length} 份`
                    : ""}
                </div>
                <div className="quick-results">
                  {results.items.map((item) => (
                    <button key={item.id} onClick={() => setSelected(item.id)}>
                      <div>
                        <span className="archive-list-meta">
                          <small>
                            {item.id} · {item.categoryLabel}
                          </small>
                          <ArchiveBadge item={item} />
                        </span>
                        <h3>
                          <Highlight text={item.title} terms={item.matchedTerms} />
                        </h3>
                        {item.heading && item.heading !== item.title && <h4>{item.heading}</h4>}
                        <p>
                          <Highlight text={item.excerpt} terms={item.matchedTerms} />
                        </p>
                      </div>
                      <ArrowRight size={16} />
                    </button>
                  ))}
                </div>
              </>
            ) : (
              <NoResults>试试更短的关键词，或选择一个常用规则。</NoResults>
            )}
          </>
        )}
      </div>
      <footer>
        <span>
          <ShieldCheck size={13} />
          {gm ? "管理层全部可读档案" : "公开与本人已授权档案"}
        </span>
        <Link to={`${base}/archives${selected ? `?id=${encodeURIComponent(selected)}` : ""}`}>
          前往完整档案室
          <ArrowUpRight size={13} />
        </Link>
      </footer>
    </dialog>
  );
}
