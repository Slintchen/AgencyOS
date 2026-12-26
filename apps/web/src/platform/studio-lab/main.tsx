import { useCallback, useState, useEffect, useRef, useLayoutEffect, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import {
  ArrowLeft,
  ArrowUp,
  ArrowDown,
  BookOpen,
  LibraryBig,
  ImagePlus,
  PackageCheck,
  ChevronRight,
  Copy,
  Eye,
  Focus,
  FolderOpen,
  List,
  LockKeyhole,
  Moon,
  Plus,
  Save,
  Sun,
  Trash2,
  X,
  Pencil,
  Ellipsis,
  FileText,
} from "lucide-react";
import { usePlatformTheme } from "../theme";
import logo from "../../assets/run/logo.webp";
import { Cloud, Files, ChevronDown } from "lucide-react";
import { getToken } from "../../api";
import { prepareCover } from "../shelf/cover";
import { SyncPanel } from "../sync/SyncPanel";
import { Blocks, Player, Text, Render } from "./Blocks";
import { ChapterResources, ResourceLibrary, ResourceEditor } from "./ResourcePanel";
import { ProjectRules, ProjectRulesButton } from "./ProjectRules";
import { ExportPanel } from "./document/ExportPanel";
import { ReleasePanel } from "./release/MapReleasePanel";
import { MapReadiness } from "./MapReadiness";
import { MapWorkspace } from "./MapWorkspace";
import { commitMapDraft, type MapEdit } from "./mapEdits";
import { completeProjectNotice, githubBackup, uploadShelfProject } from "./backup";
import {
  draft as newDraft,
  copyDraft,
  lastPosition,
  remember,
  recentId,
  playerChapters,
  chapter as newChapter,
  saveLocal,
  load,
  list,
  parseDraft,
  importStudioFile,
  verifyDraftMaps,
  fromSource,
  toSource,
  type Entry,
  type Chapter,
  type Saved,
  type Draft,
} from "./local";
import { resources as legacyResources, type Resource } from "./sample";
import { ruleExample } from "./ruleExample";
import { hasAdaptations } from "../../../../../packages/studio-core/adaptations.js";
import "../base.css";
import "../themes/agency-tokens.css";
import "./studio.css";
import "./resources.css";
import "./project-rules.css";

function download(name: string, text: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
function report(e: unknown) {
  alert(e instanceof Error ? e.message : "操作失败，请检查文件和本机存储。");
}
const number = (n: number) => String(n + 1).padStart(2, "0");
function Modal({
  title,
  close,
  children,
  side,
  busy = false,
  suspended = false,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
  side?: "left" | "right" | "preview" | "studio-publication";
  busy?: boolean;
  suspended?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const previous = useRef<{ element: HTMLElement; top: number } | null>(null);
  useLayoutEffect(() => {
    if (suspended) return;
    const dialog = ref.current!;
    dialog.showModal();
    if (previous.current) {
      previous.current.element.focus({ preventScroll: true });
      dialog.scrollTop = previous.current.top;
    }
    return () => {
      const element = document.activeElement;
      if (element instanceof HTMLElement && dialog.contains(element))
        previous.current = { element, top: dialog.scrollTop };
      dialog.close();
    };
  }, [suspended]);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      className={side}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
    >
      <header>
        <strong>{title}</strong>
        <button aria-label="关闭" disabled={busy} onClick={close}>
          <X />
        </button>
      </header>
      {children}
    </dialog>
  );
}
function ShelfExport({ draft, close }: { draft: Draft; close: () => void }) {
  const [step, setStep] = useState<"confirm" | "cover" | "done">("confirm");
  const [cover, setCover] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const file = useRef<HTMLInputElement>(null);
  async function choose(image: File) {
    setBusy(true);
    setError("");
    setCover(null);
    try {
      const png = await prepareCover(image);
      if (!png) throw Error("封面文件为空，请重新选择。");
      setCover(png);
    } catch (e) {
      setError(e instanceof Error ? e.message : "无法读取封面。");
    } finally {
      setBusy(false);
    }
  }
  async function submit() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await uploadShelfProject(draft, cover);
      setStep("done");
    } catch (e) {
      setError(e instanceof Error ? e.message : "导出失败，请稍后重试。");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title={step === "done" ? "已导出到书架" : "导出到书架"} close={close} busy={busy}>
      <div className="shelf-export" aria-live="polite">
        {step === "confirm" && (
          <>
            <p>
              请确认您的剧本已完成，书架内剧本无法直接编辑，需下载后重新导入剧本工作室才可编辑。
            </p>
            <p className="shelf-hint">
              《{draft.title}》共 {draft.chapters.length}{" "}
              章。每次导出都会新增一本，默认仅自己可见，不会发布或分享。{completeProjectNotice}
              单稿最多 100 MiB，封面另计书架配额。
            </p>
            <div className="export-actions">
              <button className="outline" onClick={close}>
                取消
              </button>
              <button className="primary" onClick={() => setStep("cover")}>
                确认
              </button>
            </div>
          </>
        )}
        {step === "cover" && (
          <>
            <p>是否上传封面？</p>
            <p className="shelf-hint">
              建议使用 3:4 竖图，支持 PNG、JPEG 和 WebP。跳过后将使用默认封面。
            </p>
            <div className="cover-choice">
              <div className="cover-sample">
                <img
                  className={cover ? "" : "default"}
                  src={cover ? "data:image/png;base64," + cover : logo}
                  alt={cover ? "封面预览" : "默认封面"}
                />
              </div>
              <div>
                <input
                  ref={file}
                  type="file"
                  hidden
                  accept="image/png,image/jpeg,image/webp"
                  aria-label="选择封面文件"
                  onChange={(e) => {
                    const image = e.target.files?.[0];
                    e.target.value = "";
                    if (image) void choose(image);
                  }}
                />
                <button className="outline" disabled={busy} onClick={() => file.current?.click()}>
                  <ImagePlus />
                  {cover ? "更换封面" : "上传封面"}
                </button>
                {cover && (
                  <button
                    className="clear-cover"
                    disabled={busy}
                    onClick={() => {
                      setCover(null);
                      setError("");
                    }}
                  >
                    使用默认封面
                  </button>
                )}
              </div>
            </div>
            {!getToken() && (
              <p className="export-error">请先登录平台，再从模块大厅进入剧本工作室导出。</p>
            )}
            {error && (
              <p className="export-error" role="alert">
                {error}
              </p>
            )}
            <div className="export-actions">
              <button className="outline" disabled={busy} onClick={close}>
                取消
              </button>
              <button
                className="primary"
                disabled={busy || !getToken()}
                onClick={() => void submit()}
              >
                {busy ? "处理中…" : cover ? "确认导出" : "不上传，直接导出"}
              </button>
            </div>
          </>
        )}
        {step === "done" && (
          <>
            <p>《{draft.title}》已加入个人书架。本机工程仍可继续编辑。</p>
            <div className="export-actions">
              <a className="outline" href="/workspace/profile">
                查看书架
              </a>
              <button className="primary" onClick={close}>
                继续编辑
              </button>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
type Panel =
  | "目录"
  | "资源"
  | "关联资源"
  | "章节操作"
  | "玩家预览"
  | "剧本名称"
  | "工程"
  | "文档出版"
  | "剧本信息与规则"
  | "新建剧本"
  | "复制当前剧本"
  | "同步"
  | "导出到书架"
  | "发布私有快照"
  | "新资源"
  | "源码"
  | Resource;
function Studio({ initial, replace }: { initial: Saved; replace: (s: Saved) => void }) {
  const { isDark, toggleTheme } = usePlatformTheme();
  const [draft, setDraft] = useState(initial.draft);
  const [position] = useState(() => lastPosition(initial.draft));
  const [index, setIndex] = useState(position.index);
  const [page, setPage] = useState(position.page);
  const [bookQuery, setBookQuery] = useState("");
  const [switching, setSwitching] = useState(false);
  const [bookError, setBookError] = useState("");
  const [fold, collapse] = useState(false);
  const [search, filter] = useState("");
  const [books, setBooks] = useState<Entry[]>([]);
  const [time, setTime] = useState(initial.time);
  const [auto, setAuto] = useState(() => localStorage.getItem("studio.auto") !== "off");
  const [error, setError] = useState("");

  const [stored, setStored] = useState(initial);
  const lastSaved = useRef(initial);
  const [mapEdit, setMapEdit] = useState<MapEdit>();
  const dirty = draft !== stored.draft;
  const writing = useRef<Promise<boolean> | null>(null);
  const pendingDraft = useRef<Draft | null>(null);
  const [rendered, render] = useState(false);
  const [focus, setFocus] = useState(false);
  const [panel, open] = useState<Panel>();
  const chapter = draft.chapters[index];
  const editor = useRef<HTMLElement>(null);
  const previousScroll = useRef(0);
  const previewScroll = useRef<number | null>(null);
  useEffect(() => {
    if (time) remember(draft.id, { chapterId: chapter.id, page });
  }, [chapter.id, draft.id, page, time]);
  useLayoutEffect(() => {
    if (!panel && previewScroll.current !== null && editor.current) {
      editor.current.scrollTop = previewScroll.current;
      previewScroll.current = null;
      document
        .querySelector<HTMLButtonElement>('.bar [aria-label="玩家预览"]')
        ?.focus({ preventScroll: true });
    }
  }, [panel]);
  const [atNotes, setAtNotes] = useState(false);
  function jump() {
    const area = editor.current!;
    const target = area.querySelector<HTMLElement>(atNotes ? ".writing" : ".notes");
    if (!target) return;
    if (atNotes) area.scrollTop = previousScroll.current;
    else {
      previousScroll.current = area.scrollTop;
      area.querySelector(".notes")?.scrollIntoView({ block: "start" });
    }
    target.querySelector("textarea")?.focus({ preventScroll: true });
    setAtNotes(!atNotes);
  }
  const close = () => open(undefined);
  function update(next: Draft) {
    setDraft(
      next.formatVersion !== 4 && hasAdaptations(next) ? { ...next, formatVersion: 4 } : next,
    );
  }
  function edit(patch: Partial<Chapter>) {
    update({
      ...draft,
      chapters: draft.chapters.map((c) => (c.id === chapter.id ? { ...c, ...patch } : c)),
    });
  }
  function select(i: number) {
    setPage(undefined);
    setIndex(i);
    close();
  }
  useLayoutEffect(() => {
    setAtNotes(false);
    editor.current?.scrollTo(0, 0);
  }, [chapter.id, page]);
  const save = useCallback(() => {
    if (writing.current) return writing.current;
    pendingDraft.current = draft;
    const task = saveLocal(draft, time, stored.draft.library !== draft.library)
      .then((t) => {
        lastSaved.current = { draft, time: t };
        setTime(t);
        setStored(lastSaved.current);
        setError("");

        return true;
      })
      .catch((e: Error) => {
        setError("本地保存失败 · " + e.message);
        return false;
      })
      .finally(() => {
        writing.current = null;
      });
    writing.current = task;
    return task;
  }, [draft, stored, time]);
  async function saveMap(next: Draft) {
    const saved = await commitMapDraft(next, writing.current, () => lastSaved.current, saveLocal);
    lastSaved.current = saved;
    setDraft(saved.draft);
    setTime(saved.time);
    setStored(saved);
    setError("");
    setMapEdit(undefined);
    close();
    requestAnimationFrame(() => {
      const button = Array.from(
        document.querySelectorAll<HTMLButtonElement>(".assets [data-resource]"),
      ).find((el) => el.dataset.resource === mapEdit?.item.id);
      (button?.offsetWidth
        ? button
        : editor.current?.querySelector<HTMLButtonElement>(".show-assets")
      )?.focus({ preventScroll: true });
    });
  }
  const tick = useRef(() => {});
  useLayoutEffect(() => {
    tick.current = () => {
      if (!mapEdit && auto && (dirty || !time)) void save();
    };
  }, [auto, dirty, save, time, mapEdit]);
  useEffect(() => {
    const id = setInterval(() => tick.current(), 10000);
    const hide = () => {
      if (document.hidden) tick.current();
    };
    document.addEventListener("visibilitychange", hide);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", hide);
    };
  }, []);
  async function switchBook(next: Draft | string) {
    if (writing.current) {
      if (!(await writing.current)) throw Error("请先导出当前草稿，避免丢失。");
      if (pendingDraft.current !== draft) throw Error("当前内容仍在修改，请保存后再切换。");
    } else if ((dirty || !time) && !(await save())) throw Error("请先导出当前草稿，避免丢失。");
    if (typeof next === "string") {
      replace(await load(next));
      return;
    }
    replace({ draft: next, time: await saveLocal(next, 0, true) });
  }
  async function openProject(next: string | Draft) {
    if (switching) return;
    setSwitching(true);
    setBookError("");
    try {
      await switchBook(next);
    } catch (e) {
      setBookError(e instanceof Error ? e.message : "无法打开本机工程。");
    } finally {
      setSwitching(false);
    }
  }
  async function restore(raw: string, filename?: string) {
    const next = filename === undefined ? parseDraft(raw) : importStudioFile(filename, raw);
    if (confirm(`将「${next.title}」导入为新的本地副本？共 ${next.chapters.length} 章。`)) {
      await verifyDraftMaps(next);
      await switchBook(next);
    }
  }
  useEffect(() => {
    function keys(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        if (!panel) save();
      }
      if (e.key === "Escape" && !panel) setFocus(false);
    }
    function warn(e: BeforeUnloadEvent) {
      e.preventDefault();
      e.returnValue = true;
    }
    if (!mapEdit) window.addEventListener("keydown", keys);
    if (dirty || mapEdit) window.addEventListener("beforeunload", warn);
    return () => {
      window.removeEventListener("keydown", keys);
      window.removeEventListener("beforeunload", warn);
    };
  }, [save, dirty, panel, mapEdit]);
  function insert(copy: boolean) {
    const chapters = [...draft.chapters];
    const id = crypto.randomUUID();
    chapters.splice(
      index + 1,
      0,
      copy
        ? {
            ...chapter,
            id,
            title: chapter.title.slice(0, 95) + " · 副本",
            publicResources: [],
            blocks: structuredClone(chapter.blocks).map((b) => ({
              ...b,
              id: crypto.randomUUID(),
              target: b.target === chapter.id ? id : b.target,
            })),
          }
        : newChapter(),
    );
    update({ ...draft, chapters });
    select(index + 1);
    requestAnimationFrame(() => editor.current?.querySelector("input")?.select());
  }
  function move(delta: number) {
    const next = index + delta;
    const chapters = [...draft.chapters];
    chapters.splice(index, 1);
    chapters.splice(next, 0, chapter);
    update({ ...draft, chapters });
    select(next);
  }
  function remove() {
    if (draft.chapters.some((c) => c !== chapter && c.blocks.some((b) => b.target === chapter.id)))
      return alert("其他章节仍有分支指向本章，请先调整目标。");
    const note = chapter.blocks.some((b) => b.adaptations?.length) ? "、全部规则适配" : "";
    if (!confirm(`删除「${chapter.title}」及其笔记${note}？其他章节和资源不受影响。`)) return;
    const chapters = draft.chapters.filter((c) => c.id !== chapter.id);
    update({ ...draft, chapters });
    select(Math.min(index, chapters.length - 1));
  }
  if (panel === "玩家预览")
    return (
      <div className="agency-workspace studio" data-platform-theme={isDark ? "dark" : "light"}>
        <Modal side="preview" title="玩家预览" close={close}>
          <Player
            first={index}
            chapters={playerChapters(draft.chapters, draft.library)}
            resolveChoice={(chapterId, blockId) => {
              const source = draft.chapters.find((c) => c.id === chapterId);
              const choice = source?.blocks.find((b) => b.id === blockId && b.kind === "分支选择");
              return choice?.target ? draft.chapters.findIndex((c) => c.id === choice.target) : -1;
            }}
          />
        </Modal>
      </div>
    );
  const matchingBooks = books.filter((b) =>
    b.title.toLowerCase().includes(bookQuery.trim().toLowerCase()),
  );
  const projectRules = (
    <ProjectRulesButton
      rules={draft.rules}
      disabled={switching}
      open={() => open("剧本信息与规则")}
    />
  );
  const directory = (
    <>
      <button className="book" onClick={() => open("剧本名称")}>
        <BookOpen />
        <b>{draft.title}</b>
        <Pencil />
      </button>
      {projectRules}
      <button
        className="part"
        aria-pressed={page === "outline"}
        onClick={() => {
          setPage("outline");
          close();
        }}
      >
        <FileText />
        大纲
      </button>
      <div className="line heading">
        <button aria-expanded={!fold} onClick={() => collapse(!fold)}>
          <ChevronDown />
          章节目录 <small>{draft.chapters.length}</small>
        </button>
        <button
          aria-label="新增章节"
          onClick={() => {
            filter("");
            collapse(false);
            insert(false);
          }}
        >
          <Plus />
        </button>
      </div>
      {!fold && (
        <>
          <input
            type="search"
            className="filter"
            aria-label="查找章节"
            value={search}
            onChange={(e) => filter(e.target.value)}
            placeholder="输入幕号或标题"
          />
          <nav aria-label="章节目录">
            {draft.chapters.map(
              (c, i) =>
                (!search || c.title.includes(search) || Number(search) === i + 1) && (
                  <button
                    key={c.id}
                    aria-current={!page && i === index ? "step" : undefined}
                    onClick={() => select(i)}
                  >
                    <span>{number(i)}</span>
                    {c.title || "未命名章节"}
                  </button>
                ),
            )}
          </nav>
        </>
      )}
      <button
        className="part"
        aria-pressed={page === "appendix"}
        onClick={() => {
          setPage("appendix");
          close();
        }}
      >
        <BookOpen />
        附录
      </button>
      <p className="foot">
        本机工程由当前浏览器共用，请定期导出。
        <br />
        保存草稿不会上传。清除浏览器数据前请导出完整工程。
      </p>
    </>
  );
  const assets = <ChapterResources chapter={chapter} library={draft.library} open={open} />;
  return (
    <div
      className="agency-workspace studio"
      data-platform-theme={isDark ? "dark" : "light"}
      data-focus={focus}
      inert={!!mapEdit}
    >
      <header className="bar">
        <a href="/workspace" title="返回模块大厅" aria-label="返回模块大厅">
          <ArrowLeft />
          <img src={logo} alt="" />
          <strong>AgencyOS</strong>
        </a>
        <b>剧本工作室</b>
        <button
          className="file-button"
          aria-label="本地工程"
          onClick={() => {
            setBookQuery("");
            setBookError("");
            void list().then(setBooks).catch(report);
            open("工程");
          }}
        >
          <Files />
          <span>工程</span>
        </button>
        <button
          className="shelf-button"
          aria-label="导出到书架"
          title="导出到书架"
          onClick={() => open("导出到书架")}
        >
          <LibraryBig />
          <span>导出到书架</span>
        </button>
        <button
          className="release-button"
          aria-label="发布私有快照"
          title="发布私有快照"
          onClick={() => open("发布私有快照")}
        >
          <PackageCheck />
          <span>发布私有快照</span>
        </button>
        <div className="saving">
          <label>
            <input
              type="checkbox"
              checked={auto}
              onChange={(e) => {
                setAuto(e.target.checked);
                localStorage.setItem("studio.auto", e.target.checked ? "on" : "off");
              }}
            />
            自动保存
          </label>
          <span className="status" role="status">
            {time
              ? `${dirty ? "未保存 · " : ""}上次保存 ${new Date(time).toLocaleTimeString("zh-CN", { hour12: false })}`
              : "尚未保存"}
          </span>
        </div>
        <button
          className="sync-button"
          aria-label="云同步"
          title="云同步"
          onClick={() => open("同步")}
        >
          <Cloud />
        </button>
        <button
          className="theme"
          aria-label={isDark ? "切换日间模式" : "切换夜间模式"}
          onClick={toggleTheme}
        >
          {isDark ? <Sun /> : <Moon />}
        </button>
        <button
          className="outline"
          aria-label="玩家预览"
          disabled={!!page}
          title={page ? "大纲和附录仅主持可见，请切回章节预览。" : "预览当前章节"}
          onClick={() => {
            previewScroll.current = editor.current?.scrollTop ?? 0;
            open("玩家预览");
          }}
        >
          <Eye />
          <span>玩家预览</span>
        </button>
        <button className="primary" title="保存到本机 (Ctrl / ⌘ + S)" onClick={save}>
          <Save />
          保存草稿
        </button>
      </header>
      <div className="workspace">
        <aside className="directory">{directory}</aside>
        <main ref={editor}>
          <MapReadiness />
          {error && (
            <p className="save-error" role="alert">
              {error}
            </p>
          )}
          <div className="paper">
            <div className="tools">
              <button className="show-index" onClick={() => open("目录")}>
                <List />
                目录
              </button>
              <span className="chapter-n">{page ? "仅主持可见" : `第 ${number(index)} 章`}</span>
              {!page && chapter.blocks.some((b) => ["主持笔记", "演出提示"].includes(b.kind)) && (
                <button className="jump" onClick={jump} title={atNotes ? "返回正文" : "跳到笔记"}>
                  {atNotes ? <BookOpen /> : <LockKeyhole />}
                  {atNotes ? "返回正文" : "跳到笔记"}
                </button>
              )}
              <button className="focus" aria-pressed={focus} onClick={() => setFocus(!focus)}>
                <Focus />
                {focus ? "退出专注" : "专注"}
              </button>
              {!page && (
                <button className="show-assets" onClick={() => open("资源")}>
                  <FolderOpen />
                  资源
                </button>
              )}
              {!page && (
                <button onClick={() => open("章节操作")} aria-label="章节操作">
                  <Ellipsis />
                </button>
              )}
            </div>
            {page ? (
              <>
                <h1 className="title">{page === "outline" ? "大纲" : "附录"}</h1>
                <div className="block-mode">
                  <small>仅主持可见 · Markdown</small>
                  <button onClick={() => render(!rendered)}>
                    {rendered ? "继续编辑" : "排版预览"}
                  </button>
                </div>
                {rendered ? (
                  <Render text={draft[page]} />
                ) : (
                  <Text
                    name={page === "outline" ? "大纲" : "附录"}
                    value={draft[page]}
                    change={(value) => update({ ...draft, [page]: value })}
                  />
                )}
                <button className="outline" onClick={() => select(index)}>
                  返回章节
                </button>
              </>
            ) : (
              <>
                <input
                  className="title"
                  aria-label="章节标题"
                  placeholder="填写章节标题"
                  maxLength={100}
                  value={chapter.title}
                  onChange={(e) => edit({ title: e.target.value })}
                />
                <Blocks
                  key={chapter.id}
                  chapter={chapter}
                  chapters={draft.chapters}
                  rules={draft.rules}
                  change={(blocks) => edit({ blocks })}
                />
                <footer>
                  <button disabled={index === 0} onClick={() => select(index - 1)}>
                    <ArrowLeft />
                    上一章
                  </button>
                  <span>
                    {number(index)} / {number(draft.chapters.length - 1)}
                  </span>
                  <button
                    disabled={index === draft.chapters.length - 1}
                    onClick={() => select(index + 1)}
                  >
                    下一章
                    <ChevronRight />
                  </button>
                </footer>
              </>
            )}
          </div>
        </main>
        <aside className="assets">
          {page ? (
            <>
              <b>剧本资料</b>
              <p>大纲与附录不会出现在玩家预览中。</p>
              <button onClick={() => select(index)}>返回章节</button>
            </>
          ) : (
            assets
          )}
        </aside>
      </div>
      {panel === "导出到书架" && <ShelfExport draft={draft} close={close} />}
      {panel === "发布私有快照" && <ReleasePanel draft={draft} close={close} />}
      {panel === "同步" && (
        <Modal title="同步设置" close={close}>
          <p>
            {completeProjectNotice}GitHub 同步单份最多 32
            MiB，内容以明文保留在私有仓库和版本历史中。
          </p>
          <SyncPanel
            kind="studio"
            exportToShelf={() => open("导出到书架")}
            read={async () => githubBackup(draft)}
            restore={restore}
          />
        </Modal>
      )}
      {panel === "源码" && (
        <Modal title="整章纯文本 · Markdown" close={close}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              try {
                edit({
                  blocks: fromSource(
                    String(new FormData(e.currentTarget).get("text")),
                    draft.chapters,
                    chapter.blocks,
                  ),
                });
                close();
              } catch (err) {
                report(err);
              }
            }}
          >
            <p>
              保留每块的标记。此文本含主持秘密，请仅与合作作者交换。点击「应用到本章」后才写入草稿。
              {chapter.blocks.some((b) => b.adaptations?.length) &&
                "含 @ 的标记关联本机规则适配，调序时请整块移动。此文本不含适配值。"}
            </p>
            <button
              type="button"
              className="outline"
              onClick={(e) =>
                download(
                  chapter.title + ".md",
                  String(new FormData(e.currentTarget.form!).get("text")),
                )
              }
            >
              下载本章 Markdown（含主持笔记）
            </button>
            <label>
              读取合作作者发回的本章 Markdown
              <input
                type="file"
                accept=".md,.txt"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  const field = e.target.form?.querySelector<HTMLTextAreaElement>(".source");
                  e.target.value = "";
                  if (!file || !field) return;
                  try {
                    const text = await file.text();
                    fromSource(text, draft.chapters, chapter.blocks);
                    field.value = text;
                  } catch (err) {
                    report(err);
                  }
                }}
              />
            </label>
            <textarea
              name="text"
              className="source"
              aria-label="整章 Markdown"
              defaultValue={toSource(chapter.blocks)}
            />
            <button className="primary">应用到本章</button>
          </form>
        </Modal>
      )}
      {(panel === "新建剧本" || panel === "复制当前剧本") && (
        <Modal title={panel} close={close} busy={switching}>
          <form
            className="project-name"
            onSubmit={(e) => {
              e.preventDefault();
              const values = new FormData(e.currentTarget);
              const title = String(values.get("title")).trim();
              if (!title) return;
              if (panel === "复制当前剧本") {
                void openProject(copyDraft(draft, title));
                return;
              }
              const first = String(values.get("first")).trim();
              if (first) void openProject({ ...newDraft(), title, chapters: [newChapter(first)] });
            }}
          >
            <label>
              剧本名称
              <input
                required
                name="title"
                pattern=".*\S.*"
                placeholder="输入剧本名称"
                maxLength={100}
                defaultValue={panel === "复制当前剧本" ? draft.title.slice(0, 95) + " · 副本" : ""}
              />
            </label>
            {panel === "新建剧本" ? (
              <label>
                首章标题
                <input
                  name="first"
                  required
                  pattern=".*\S.*"
                  maxLength={100}
                  defaultValue="第一幕"
                />
              </label>
            ) : (
              <p>
                复制剧本信息、规则标记、全部 {draft.chapters.length}{" "}
                章、主持笔记、规则适配（含已解除标记的内容）和本地资源。副本与原稿可分别修改。
              </p>
            )}
            {bookError && (
              <p role="alert" className="save-error">
                {bookError}
              </p>
            )}
            <div className="export-actions">
              <button
                type="button"
                className="outline"
                disabled={switching}
                onClick={() => open("工程")}
              >
                返回
              </button>
              <button className="primary" disabled={switching}>
                {switching ? "保存中…" : panel === "新建剧本" ? "创建并编辑" : "创建副本"}
              </button>
            </div>
          </form>
        </Modal>
      )}
      {panel === "剧本信息与规则" && (
        <Modal title={panel} close={close}>
          <ProjectRules draft={draft} update={update} close={close} />
        </Modal>
      )}
      {panel === "文档出版" && (
        <Modal title={panel} side="studio-publication" close={close}>
          <ExportPanel draft={draft} currentId={chapter.id} />
        </Modal>
      )}
      {panel === "工程" && (
        <Modal title="本地工程" close={close} busy={switching}>
          <div className="project-files">
            {projectRules}
            <div className="project-create">
              <button onClick={() => open("新建剧本")} disabled={switching}>
                <Plus />
                新建剧本
              </button>
              <button onClick={() => open("复制当前剧本")} disabled={switching}>
                <Copy />
                复制当前剧本
              </button>
            </div>
            <button
              className="outline"
              disabled={switching}
              onClick={() => void openProject(ruleExample())}
            >
              新建多规则示例 · 铁门与看守
            </button>
            <p>切换前会在本机保存当前工程。清除站点数据前请先导出完整工程。</p>
            <div className="project-heading">
              <h3>最近保存</h3>
              <span>{books.length} 份</span>
            </div>
            {books.length > 4 && (
              <input
                aria-label="搜索本机工程"
                type="search"
                placeholder="按剧本名称查找"
                value={bookQuery}
                onChange={(e) => setBookQuery(e.target.value)}
              />
            )}
            {bookError && (
              <p role="alert" className="save-error">
                {bookError}
              </p>
            )}
            <div className="project-list">
              {matchingBooks.map((b) => (
                <button
                  key={b.id}
                  aria-current={draft.id === b.id ? "true" : undefined}
                  disabled={switching || draft.id === b.id}
                  onClick={() => void openProject(b.id)}
                >
                  <span>
                    <strong>{b.title}</strong>
                    <small>
                      {b.chapterCount ? `${b.chapterCount} 章 · ` : ""}
                      {new Date(b.time).toLocaleString("zh-CN")}
                    </small>
                  </span>
                  {draft.id === b.id ? "当前" : <ChevronRight />}
                </button>
              ))}
              {!books.length && <small>保存后可在这里重新打开剧本。</small>}
              {bookQuery && !matchingBooks.length && <small>没有匹配的剧本。</small>}
            </div>
            <div className="project-heading">
              <h3>导入与导出</h3>
            </div>
            <button className="edition-entry" disabled={switching} onClick={() => open("文档出版")}>
              <FileText />
              文档出版
              <ChevronRight />
            </button>
            <p>选章制作玩家讲义或主持稿，离线导出 Markdown、Word，或打印为 PDF。</p>
            <div className="project-heading">
              <h3>原始工程与全书正文</h3>
            </div>
            <p>{completeProjectNotice}</p>
            <button
              onClick={() => download(draft.title + ".agency-studio.json", JSON.stringify(draft))}
            >
              导出完整工程（含资源和主持笔记）
            </button>
            <p>全书正文含所有章名、公开描述和对白，可能剧透。给玩家请用「文档出版」。</p>
            <button
              onClick={() =>
                download(
                  draft.title + ".md",
                  draft.chapters
                    .map(
                      (c) =>
                        "# " +
                        c.title +
                        "\n\n" +
                        c.blocks
                          .filter((b) => ["公开描述", "人物对白"].includes(b.kind))
                          .map((b) => b.text)
                          .join("\n\n"),
                    )
                    .join("\n\n"),
                )
              }
            >
              导出公开正文 Markdown（所有章节）
            </button>
            <label>
              导入剧本工程（保留可见性）或正文（Markdown、文本按一级标题分章，导入为公开描述）
              <input
                type="file"
                accept=".json,.md,.txt"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = "";
                  if (f)
                    void f
                      .text()
                      .then((text) => restore(text, f.name))
                      .catch(report);
                }}
              />
            </label>
          </div>
        </Modal>
      )}
      {panel === "目录" && (
        <Modal side="left" title="剧本工作室" close={close}>
          {directory}
        </Modal>
      )}
      {panel === "资源" && (
        <Modal side="right" title={chapter.title} close={close}>
          {assets}
        </Modal>
      )}
      {panel === "剧本名称" && (
        <Modal title="剧本名称" close={close}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const title = String(new FormData(e.currentTarget).get("title")).trim();
              if (title) {
                update({ ...draft, title });
                close();
              }
            }}
          >
            <input
              aria-label="剧本名称"
              name="title"
              required
              pattern=".*\S.*"
              maxLength={100}
              defaultValue={draft.title}
            />
            <button className="primary">完成</button>
          </form>
        </Modal>
      )}
      {panel === "章节操作" && (
        <Modal title="章节操作" close={close}>
          <button disabled={index === 0} onClick={() => move(-1)}>
            <ArrowUp />
            上移一章
          </button>
          <button disabled={index === draft.chapters.length - 1} onClick={() => move(1)}>
            <ArrowDown />
            下移一章
          </button>
          <button onClick={() => open("源码")}>整章纯文本 · Markdown</button>
          <button onClick={() => insert(true)}>
            <Copy />
            复制本章
          </button>
          <button disabled={draft.chapters.length <= 1} className="destructive" onClick={remove}>
            <Trash2 />
            删除本章
          </button>
        </Modal>
      )}
      {panel === "关联资源" && (
        <Modal title="关联资源 · 本机" close={close}>
          <ResourceLibrary
            draft={draft}
            chapter={chapter}
            update={update}
            open={open}
            close={close}
          />
        </Modal>
      )}
      {(panel === "新资源" || typeof panel === "object") && (
        <Modal
          title={panel === "新资源" ? "新建本地资源" : "编辑资源"}
          close={close}
          suspended={!!mapEdit}
        >
          <ResourceEditor
            draft={draft}
            chapter={chapter}
            resource={panel === "新资源" ? undefined : panel}
            editMap={setMapEdit}
            update={update}
            close={close}
          />
        </Modal>
      )}
      {mapEdit && (
        <MapWorkspace
          draft={draft}
          chapter={chapter}
          edit={mapEdit}
          commit={saveMap}
          cancel={() => setMapEdit(undefined)}
        />
      )}
    </div>
  );
}
function Lab() {
  const [initial, set] = useState<Saved>();
  const [error, fail] = useState("");
  useEffect(() => {
    void (async () => {
      const recent = await list();
      const last = recentId(recent);
      if (last) return set(await load(last));
      const prior = sessionStorage.getItem("agencyos.studio-lab.v1");
      if (!prior) return set({ draft: newDraft(true), time: 0 });
      // Migrating a v1 text draft must not attach the new demo's events or public clues.
      const old = JSON.parse(prior);
      const migrated = {
        ...newDraft(),
        title: old.title,
        library: legacyResources,
        chapters: old.chapters.map(
          (c: { title: string; text: string; hostNotes: string; resources: string[] }) => ({
            ...newChapter(c.title, c.text, c.hostNotes),
            resources: c.resources,
          }),
        ),
      };
      set({ draft: parseDraft(JSON.stringify(migrated)), time: 0 });
    })().catch(() => fail("无法读取本地工程，请检查浏览器存储权限。"));
  }, []);
  return initial ? (
    <Studio key={initial.draft.id} initial={initial} replace={set} />
  ) : (
    <p>{error || "正在读取本地工程…"}</p>
  );
}
createRoot(document.getElementById("root")!).render(<Lab />);
