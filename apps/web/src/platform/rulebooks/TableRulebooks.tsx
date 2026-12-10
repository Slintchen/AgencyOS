import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  BookOpen,
  FilePlus2,
  FileText,
  FileUp,
  PencilLine,
  RefreshCw,
  Trash2,
  Type,
  X,
} from "lucide-react";
import { ApiError } from "../../api";
import { isTableLive, useTableNotice } from "../realtime";
import {
  createMarkdownRulebook,
  deleteRulebook,
  listRulebooks,
  patchRulebook,
  replacePdfRulebook,
  RULEBOOK_LIMITS,
  uploadPdfRulebook,
  type Rulebook,
} from "./api";
import { cachedBookIds, pruneTable, readRulebook } from "./cache";
import {
  formatBytes,
  looksLikePdf,
  markdownBytes,
  normalizeMarkdown,
  titleFromFilename,
} from "./helpers";
import { MarkdownView } from "./MarkdownView";
import "./rulebooks.css";

// The rulebook tab of a generic table: the table's PDFs and Markdown documents, read from this
// browser's cache when it holds the same version. Hosts upload, write, rename, replace and
// remove them; what an upload or a document will look like is previewed before it is sent.

const PdfViewer = lazy(() => import("./PdfViewer"));

const pageKey = (book: Rulebook) => `agencyos.rulebook.page.${book.id}.${book.sha256.slice(0, 12)}`;
function savedPage(book: Rulebook) {
  try {
    return Number(localStorage.getItem(pageKey(book))) || 1;
  } catch {
    return 1;
  }
}
function savePage(book: Rulebook, page: number) {
  try {
    localStorage.setItem(pageKey(book), String(page));
  } catch {
    // Remembering the page is a convenience only.
  }
}

const message = (err: unknown, fallback: string) =>
  err instanceof ApiError || err instanceof Error ? err.message || fallback : fallback;

type Reading =
  | { bookId: string; sha256: string; state: "loading" }
  | { bookId: string; sha256: string; state: "error"; error: string }
  | {
      bookId: string;
      sha256: string;
      state: "ready";
      kind: "pdf";
      data: Blob;
      cached: boolean;
    }
  | {
      bookId: string;
      sha256: string;
      state: "ready";
      kind: "markdown";
      text: string;
      cached: boolean;
    };

type Dialog =
  | { kind: "upload" }
  | { kind: "replace"; book: Rulebook }
  | { kind: "write" }
  | { kind: "edit"; book: Rulebook; text: string }
  | { kind: "rename"; book: Rulebook };

export default function TableRulebooks({
  tableId,
  isHost,
  ended,
  kept,
}: {
  tableId: string;
  isHost: boolean;
  ended: boolean;
  /** The server keeps the rulebooks after the table ends (otherwise it removes them). */
  kept: boolean;
}) {
  const [books, setBooks] = useState<Rulebook[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [listError, setListError] = useState("");
  const [cached, setCached] = useState<Set<string>>(new Set());
  const [selectedId, setSelectedId] = useState("");
  const [reading, setReading] = useState<Reading | null>(null);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [actionError, setActionError] = useState("");
  const listSeq = useRef(0);
  const canManage = isHost && !ended;

  const refresh = useCallback(async () => {
    const seq = ++listSeq.current;
    try {
      const next = await listRulebooks(tableId);
      if (seq !== listSeq.current) return;
      setBooks(next);
      setListError("");
      setLoaded(true);
      setSelectedId((prev) => (next.some((b) => b.id === prev) ? prev : (next[0]?.id ?? "")));
      void pruneTable(tableId, next).then(() =>
        cachedBookIds(tableId, next).then((ids) => {
          if (seq === listSeq.current) setCached(ids);
        }),
      );
    } catch (err) {
      if (seq !== listSeq.current) return;
      setListError(message(err, "规则书列表读取失败。"));
      setLoaded(true);
    }
  }, [tableId]);

  useEffect(() => {
    setBooks([]);
    setLoaded(false);
    setSelectedId("");
    setReading(null);
    void refresh();
  }, [refresh]);
  useTableNotice(
    tableId,
    "table:rulebooks",
    () => void refresh(),
    () => void refresh(),
  );
  // Without push (or between reconnects) the list is checked now and then.
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (!isTableLive(tableId) && document.visibilityState === "visible") void refresh();
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [tableId, refresh]);

  const selected = useMemo(
    () => books.find((b) => b.id === selectedId) ?? null,
    [books, selectedId],
  );

  // Reads the selected book: again only when another book or another version is selected.
  useEffect(() => {
    if (!selected) {
      setReading(null);
      return;
    }
    const { id: bookId, sha256 } = selected;
    let cancelled = false;
    setReading((prev) =>
      prev && prev.bookId === bookId && prev.sha256 === sha256 && prev.state === "ready"
        ? prev
        : { bookId, sha256, state: "loading" },
    );
    void (async () => {
      try {
        const { data, cached: fromCache } = await readRulebook(selected);
        if (cancelled) return;
        if (selected.kind === "markdown") {
          const text = await data.text();
          if (cancelled) return;
          setReading({ bookId, sha256, state: "ready", kind: "markdown", text, cached: fromCache });
        } else setReading({ bookId, sha256, state: "ready", kind: "pdf", data, cached: fromCache });
        setCached((prev) => new Set(prev).add(bookId));
      } catch (err) {
        if (cancelled) return;
        if (err instanceof ApiError && err.code === "RULEBOOK_STALE") void refresh();
        setReading({ bookId, sha256, state: "error", error: message(err, "规则书读取失败。") });
      }
    })();
    return () => {
      cancelled = true;
    };
    // The book's identity and version decide; other fields (title) do not need a new read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.id, selected?.sha256]);

  const remove = async (book: Rulebook) => {
    if (!window.confirm(`删除规则书「${book.title}」？桌上的人都将看不到它。`)) return;
    setActionError("");
    try {
      await deleteRulebook(tableId, book.id);
      await refresh();
    } catch (err) {
      setActionError(message(err, "删除失败。"));
    }
  };
  const openEditor = async (book: Rulebook) => {
    setActionError("");
    try {
      const text =
        reading?.state === "ready" &&
        reading.kind === "markdown" &&
        reading.bookId === book.id &&
        reading.sha256 === book.sha256
          ? reading.text
          : await (await readRulebook(book)).data.text();
      setDialog({ kind: "edit", book, text });
    } catch (err) {
      setActionError(message(err, "文档读取失败。"));
    }
  };
  const done = (book?: Rulebook) => {
    setDialog(null);
    if (book) setSelectedId(book.id);
    void refresh();
  };

  const full = books.length >= RULEBOOK_LIMITS.perTable;
  const used = books.reduce((sum, b) => sum + b.size, 0);
  const room = RULEBOOK_LIMITS.tableBytes - used;

  return (
    <div className="rb-panel">
      <aside className="rb-list" aria-label="规则书列表">
        <div className="rb-list-head">
          <h3>
            <BookOpen size={16} /> 规则书
          </h3>
          <span className="rb-count">
            {books.length}/{RULEBOOK_LIMITS.perTable}
          </span>
        </div>
        {canManage && (
          <div
            className={`rb-usage ${room <= 0 ? "is-full" : ""}`}
            title="这张桌的规则书合计最多 100 MB"
          >
            <span
              style={{ width: `${Math.min(100, (used / RULEBOOK_LIMITS.tableBytes) * 100)}%` }}
            />
            <small>
              已用 {formatBytes(used)} / {formatBytes(RULEBOOK_LIMITS.tableBytes)}
            </small>
          </div>
        )}
        {canManage && (
          <div className="rb-list-actions">
            <button
              type="button"
              className="p-btn small primary"
              disabled={full}
              onClick={() => setDialog({ kind: "upload" })}
              title={full ? "每张桌最多 10 本规则书" : "上传 PDF 规则书"}
            >
              <FileUp size={14} /> 上传 PDF
            </button>
            <button
              type="button"
              className="p-btn small"
              disabled={full}
              onClick={() => setDialog({ kind: "write" })}
            >
              <FilePlus2 size={14} /> 写 Markdown
            </button>
          </div>
        )}
        {listError && (
          <div className="p-alert error">
            {listError}{" "}
            <button type="button" className="p-btn ghost small" onClick={() => void refresh()}>
              <RefreshCw size={13} /> 重试
            </button>
          </div>
        )}
        {actionError && <div className="p-alert error">{actionError}</div>}
        {loaded && !books.length && !listError && (
          <div className="rb-list-empty">
            {canManage
              ? "还没有规则书。上传一份 PDF，或直接写一篇 Markdown。"
              : ended
                ? kept
                  ? "这张桌没有留下规则书。"
                  : "这张桌已经结束，服务器已删除它的规则书。"
                : "主持人还没有放规则书。"}
          </div>
        )}
        <ul className="rb-items">
          {books.map((book) => (
            <li key={book.id}>
              <button
                type="button"
                className={`rb-item ${book.id === selectedId ? "is-active" : ""}`}
                aria-current={book.id === selectedId}
                onClick={() => setSelectedId(book.id)}
              >
                {book.kind === "pdf" ? <BookOpen size={16} /> : <FileText size={16} />}
                <span className="rb-item-text">
                  <b>{book.title}</b>
                  <small>
                    {book.kind === "pdf" ? "PDF" : "Markdown"} · {formatBytes(book.size)}
                    {cached.has(book.id) ? " · 已存本机" : ""}
                  </small>
                </span>
              </button>
              {book.id === selectedId && isHost && (
                <div className="rb-item-actions">
                  {canManage && (
                    <button
                      type="button"
                      className="p-btn ghost small"
                      onClick={() => setDialog({ kind: "rename", book })}
                    >
                      <Type size={13} /> 改名
                    </button>
                  )}
                  {canManage && book.kind === "markdown" && (
                    <button
                      type="button"
                      className="p-btn ghost small"
                      onClick={() => void openEditor(book)}
                    >
                      <PencilLine size={13} /> 编辑
                    </button>
                  )}
                  {canManage && book.kind === "pdf" && (
                    <button
                      type="button"
                      className="p-btn ghost small"
                      onClick={() => setDialog({ kind: "replace", book })}
                    >
                      <FileUp size={13} /> 换文件
                    </button>
                  )}
                  <button
                    type="button"
                    className="p-btn ghost small rb-danger"
                    onClick={() => void remove(book)}
                  >
                    <Trash2 size={13} /> 删除
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
        <p className="rb-cache-note">
          读过的规则书会存在这台设备上，版本不变就不再重新下载。
          {ended
            ? " 这张桌已经结束，规则书只读。"
            : kept
              ? ""
              : " 桌结束时，服务器会删除这张桌的规则书。"}
        </p>
      </aside>

      <section className="rb-reader" aria-live="polite">
        {!selected ? (
          <div className="rb-reader-empty">
            <BookOpen size={28} />
            <p>{books.length ? "从左侧选一本规则书。" : "这里会显示规则书。"}</p>
          </div>
        ) : !reading || reading.state === "loading" ? (
          <div className="rb-reader-empty">正在读取「{selected.title}」…</div>
        ) : reading.state === "error" ? (
          <div className="rb-reader-empty">
            <div className="p-alert error">{reading.error}</div>
          </div>
        ) : reading.kind === "markdown" ? (
          <div className="rb-reader-scroll">
            <MarkdownView source={reading.text} />
          </div>
        ) : (
          <Suspense fallback={<div className="rb-reader-empty">正在载入阅读器…</div>}>
            <PdfViewer
              key={selected.id + selected.sha256}
              data={reading.data}
              fileName={`${selected.title}.pdf`}
              initialPage={savedPage(selected)}
              onPageChange={(page) => savePage(selected, page)}
            />
          </Suspense>
        )}
      </section>

      {(dialog?.kind === "upload" || dialog?.kind === "replace") && (
        <PdfUploadDialog
          tableId={tableId}
          replacing={dialog.kind === "replace" ? dialog.book : null}
          room={room + (dialog.kind === "replace" ? dialog.book.size : 0)}
          onClose={() => setDialog(null)}
          onDone={done}
        />
      )}
      {(dialog?.kind === "write" || dialog?.kind === "edit") && (
        <MarkdownEditorDialog
          tableId={tableId}
          book={dialog.kind === "edit" ? dialog.book : null}
          room={room + (dialog.kind === "edit" ? dialog.book.size : 0)}
          initialText={dialog.kind === "edit" ? dialog.text : ""}
          onClose={() => setDialog(null)}
          onDone={done}
        />
      )}
      {dialog?.kind === "rename" && (
        <RenameDialog
          tableId={tableId}
          book={dialog.book}
          onClose={() => setDialog(null)}
          onDone={done}
        />
      )}
    </div>
  );
}

function Modal({
  label,
  wide,
  busy,
  onClose,
  children,
}: {
  label: string;
  wide?: boolean;
  busy?: boolean;
  onClose: () => void;
  children: React.ReactNode;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [busy, onClose]);
  return (
    <div
      className="platform-overlay"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <section
        className={`platform-modal rb-modal ${wide ? "is-wide" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-label={label}
      >
        <div className="platform-modal-head">
          <h2>{label}</h2>
          <button
            type="button"
            className="p-btn ghost small"
            aria-label="关闭"
            disabled={busy}
            onClick={onClose}
          >
            <X size={16} />
          </button>
        </div>
        {children}
      </section>
    </div>
  );
}

function PdfUploadDialog({
  tableId,
  replacing,
  room,
  onClose,
  onDone,
}: {
  tableId: string;
  replacing: Rulebook | null;
  /** Bytes the table has left for this file. */
  room: number;
  onClose: () => void;
  onDone: (book?: Rulebook) => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [error, setError] = useState("");
  const [progress, setProgress] = useState<number | null>(null);
  const abortRef = useRef<(() => void) | null>(null);

  const choose = async (picked: File | undefined) => {
    setError("");
    setFile(null);
    if (!picked) return;
    if (picked.size > RULEBOOK_LIMITS.pdfBytes)
      return setError(`文件有 ${formatBytes(picked.size)}，PDF 规则书最大 50 MB。`);
    if (picked.size > room)
      return setError(
        `文件有 ${formatBytes(picked.size)}，这张桌只剩 ${formatBytes(Math.max(0, room))}（每桌合计最多 100 MB）。先删掉一些规则书再传。`,
      );
    const head = new Uint8Array(await picked.slice(0, 1024).arrayBuffer());
    if (!looksLikePdf(head)) return setError("这不是 PDF 文件。");
    setFile(picked);
    if (!replacing && !title.trim()) setTitle(titleFromFilename(picked.name));
  };

  const submit = async () => {
    if (!file) return;
    setError("");
    setProgress(0);
    const sending = replacing
      ? replacePdfRulebook(tableId, replacing.id, file, setProgress)
      : uploadPdfRulebook(tableId, file, title.trim(), setProgress);
    abortRef.current = sending.abort;
    try {
      onDone(await sending.done);
    } catch (err) {
      setProgress(null);
      if (!(err instanceof ApiError && err.code === "ABORTED"))
        setError(message(err, "上传失败。"));
    } finally {
      abortRef.current = null;
    }
  };
  const uploading = progress !== null;

  return (
    <Modal
      label={replacing ? `换掉「${replacing.title}」的文件` : "上传 PDF 规则书"}
      wide
      busy={uploading}
      onClose={onClose}
    >
      <div className="rb-upload">
        <div className="rb-upload-form">
          <div className="p-field">
            <label htmlFor="rb-file">PDF 文件（最大 50 MB）</label>
            <input
              id="rb-file"
              type="file"
              accept="application/pdf,.pdf"
              className="p-input"
              disabled={uploading}
              onChange={(e) => void choose(e.target.files?.[0])}
            />
            {file && (
              <small>
                {file.name} · {formatBytes(file.size)}
              </small>
            )}
          </div>
          {!replacing && (
            <div className="p-field">
              <label htmlFor="rb-title">标题</label>
              <input
                id="rb-title"
                className="p-input"
                value={title}
                maxLength={RULEBOOK_LIMITS.title}
                disabled={uploading}
                placeholder="缺省用文件名"
                onChange={(e) => setTitle(e.target.value)}
              />
            </div>
          )}
          {error && <div className="p-alert error">{error}</div>}
          {uploading && (
            <div
              className="rb-progress"
              role="progressbar"
              aria-valuenow={Math.round(progress * 100)}
            >
              <span style={{ width: `${Math.round(progress * 100)}%` }} />
              <em>{progress < 1 ? `正在上传 ${Math.round(progress * 100)}%` : "正在保存…"}</em>
            </div>
          )}
          <div className="p-actions">
            {uploading ? (
              <button type="button" className="p-btn" onClick={() => abortRef.current?.()}>
                取消上传
              </button>
            ) : (
              <button type="button" className="p-btn" onClick={onClose}>
                取消
              </button>
            )}
            <button
              type="button"
              className="p-btn primary"
              disabled={!file || uploading}
              onClick={() => void submit()}
            >
              <FileUp size={15} /> {replacing ? "换上这份" : "上传"}
            </button>
          </div>
          <p className="rb-hint">右侧是玩家将看到的样子。确认无误再上传。</p>
        </div>
        <div className="rb-upload-preview" aria-label="上传效果预览">
          {file ? (
            <Suspense fallback={<div className="rb-reader-empty">正在载入预览…</div>}>
              <PdfViewer
                key={`${file.name}:${file.size}:${file.lastModified}`}
                data={file}
                fileName={file.name}
              />
            </Suspense>
          ) : (
            <div className="rb-reader-empty">选好文件后在这里预览。</div>
          )}
        </div>
      </div>
    </Modal>
  );
}

function MarkdownEditorDialog({
  tableId,
  book,
  room,
  initialText,
  onClose,
  onDone,
}: {
  tableId: string;
  book: Rulebook | null;
  /** Bytes the table has left for this document. */
  room: number;
  initialText: string;
  onClose: () => void;
  onDone: (book?: Rulebook) => void;
}) {
  const [title, setTitle] = useState(book?.title ?? "");
  const [text, setText] = useState(initialText);
  const [view, setView] = useState<"edit" | "preview">("edit");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const bytes = markdownBytes(text);
  const tooLarge = bytes > RULEBOOK_LIMITS.markdownBytes;
  const noRoom = !tooLarge && bytes > room;
  // Compared as they are saved: the title trimmed, line ends normalised.
  const titleChanged = title.trim() !== (book?.title ?? "");
  const textChanged = normalizeMarkdown(text) !== normalizeMarkdown(initialText);
  const dirty = titleChanged || textChanged;

  const close = () => {
    if (dirty && !window.confirm("放弃没有保存的修改？")) return;
    onClose();
  };
  const save = async () => {
    setError("");
    setSaving(true);
    try {
      const saved = book
        ? await patchRulebook(tableId, book.id, {
            ...(titleChanged ? { title: title.trim() } : {}),
            ...(textChanged ? { markdown: text } : {}),
            version: book.version,
          })
        : await createMarkdownRulebook(tableId, title.trim(), text);
      onDone(saved);
    } catch (err) {
      setSaving(false);
      setError(
        err instanceof ApiError && err.code === "RULEBOOK_VERSION"
          ? "这篇文档在你编辑时被别的主持人改过了。复制好你的修改，关闭后重新打开再改。"
          : message(err, "保存失败。"),
      );
    }
  };
  const unchanged = !!book && !dirty;

  return (
    <Modal
      label={book ? `编辑「${book.title}」` : "写一篇 Markdown 规则书"}
      wide
      busy={saving}
      onClose={close}
    >
      <div className="rb-editor">
        <div className="rb-editor-top">
          <div className="p-field">
            <label htmlFor="rb-md-title">标题</label>
            <input
              id="rb-md-title"
              className="p-input"
              value={title}
              maxLength={RULEBOOK_LIMITS.title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </div>
          <div className="p-tabs rb-editor-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={view === "edit"}
              className={`p-tab ${view === "edit" ? "active" : ""}`}
              onClick={() => setView("edit")}
            >
              编辑
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={view === "preview"}
              className={`p-tab ${view === "preview" ? "active" : ""}`}
              onClick={() => setView("preview")}
            >
              预览
            </button>
          </div>
        </div>
        <div className={`rb-editor-panes show-${view}`}>
          <textarea
            className="p-input rb-editor-text"
            value={text}
            spellCheck={false}
            aria-label="Markdown 正文"
            placeholder={
              "# 标题\n\n正文……\n\n- 列表\n\n| 表头 | 表头 |\n| --- | --- |\n| 内容 | 内容 |"
            }
            onChange={(e) => setText(e.target.value)}
          />
          <div className="rb-editor-preview" aria-label="预览">
            {text.trim() ? (
              <MarkdownView source={text} />
            ) : (
              <p className="rb-hint">预览会显示在这里，和玩家看到的一样。</p>
            )}
          </div>
        </div>
        <div className="rb-editor-foot">
          <span className={tooLarge || noRoom ? "rb-over" : "rb-hint"}>
            {noRoom
              ? `这张桌只剩 ${formatBytes(Math.max(0, room))}（每桌合计最多 100 MB）`
              : `${formatBytes(bytes)} / 200 KB · 支持标题、列表、表格、粗斜体和链接；HTML 会按原文显示`}
          </span>
          {error && <div className="p-alert error">{error}</div>}
          <div className="p-actions">
            <button type="button" className="p-btn" disabled={saving} onClick={close}>
              取消
            </button>
            <button
              type="button"
              className="p-btn primary"
              disabled={saving || tooLarge || noRoom || !title.trim() || unchanged}
              onClick={() => void save()}
            >
              {saving ? "正在保存…" : "保存"}
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
}

function RenameDialog({
  tableId,
  book,
  onClose,
  onDone,
}: {
  tableId: string;
  book: Rulebook;
  onClose: () => void;
  onDone: (book?: Rulebook) => void;
}) {
  const [title, setTitle] = useState(book.title);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError("");
    try {
      onDone(await patchRulebook(tableId, book.id, { title: title.trim() }));
    } catch (err) {
      setSaving(false);
      setError(message(err, "改名失败。"));
    }
  };
  return (
    <Modal label="规则书改名" busy={saving} onClose={onClose}>
      <form onSubmit={(e) => void save(e)}>
        <div className="p-field">
          <label htmlFor="rb-rename">标题</label>
          <input
            id="rb-rename"
            className="p-input"
            value={title}
            maxLength={RULEBOOK_LIMITS.title}
            autoFocus
            onChange={(e) => setTitle(e.target.value)}
          />
        </div>
        {error && <div className="p-alert error">{error}</div>}
        <div className="p-actions">
          <button type="button" className="p-btn" disabled={saving} onClick={onClose}>
            取消
          </button>
          <button
            type="submit"
            className="p-btn primary"
            disabled={saving || !title.trim() || title.trim() === book.title}
          >
            保存
          </button>
        </div>
      </form>
    </Modal>
  );
}
