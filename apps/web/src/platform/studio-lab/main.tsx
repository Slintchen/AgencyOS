import { useCallback, useState, useEffect, useRef, useLayoutEffect, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import {
  ArrowLeft,
  ArrowUp,
  ArrowDown,
  BookOpen,
  Check,
  ChevronRight,
  Copy,
  Eye,
  Focus,
  FolderOpen,
  List,
  LockKeyhole,
  Map,
  Moon,
  Plus,
  Save,
  Sun,
  Trash2,
  UserRound,
  X,
  Search,
  Pencil,
  Ellipsis,
  FileText,
} from "lucide-react";
import { usePlatformTheme } from "../theme";
import logo from "../../assets/run/logo.webp";
import ground from "../../assets/run/ground.webp";
import objects from "../../assets/run/objects.webp";
import rugs from "../../assets/run/rugs.webp";
import props from "../../assets/run/props.webp";
import lights from "../../assets/run/lights.webp";
import cell from "./cell.svg";
import { sample, resources, type Draft, type Chapter, type Resource } from "./sample";
import "../base.css";
import "../themes/agency-tokens.css";
import "./studio.css";

const storeKey = "agencyos.studio-lab.v1";
function readDraft(): Draft {
  try {
    const saved = sessionStorage.getItem(storeKey);
    if (saved) return JSON.parse(saved);
  } catch {
    /* A temporary draft still works without storage. */
  }
  return sample;
}
const number = (n: number) => String(n + 1).padStart(2, "0");
function MapImage({ id }: { id: string }) {
  return id === "cell" ? (
    <img src={cell} alt="旧海关地下层平面图，红点标出牢房" />
  ) : (
    <span className="inn">
      {[ground, rugs, objects, props, lights].map((src) => (
        <img key={src} src={src} alt="" />
      ))}
    </span>
  );
}
function Modal({
  title,
  close,
  children,
  side,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
  side?: "left" | "right" | "preview";
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      className={side}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <header>
        <strong>{title}</strong>
        <button aria-label="关闭" onClick={close}>
          <X />
        </button>
      </header>
      {children}
    </dialog>
  );
}
function Writing({
  notes = false,
  value,
  change,
}: {
  notes?: boolean;
  value: string;
  change: (text: string) => void;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const title = notes ? "主持笔记" : "公开描述";
  useLayoutEffect(() => {
    if (CSS.supports("field-sizing", "content")) return;
    const field = ref.current!;
    const resize = () => {
      field.style.height = "auto";
      field.style.height = `${field.scrollHeight}px`;
    };
    resize();
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, [value]);
  return (
    <label className={notes ? "writing notes" : "writing"}>
      <span className="line">
        {notes ? <LockKeyhole /> : <Eye />}
        <b>{title}</b>
        <small>{notes ? "仅主持可见" : "玩家可见"}</small>
        <span className="count">{value.length} / 4000</span>
      </span>
      <textarea
        aria-label={title}
        ref={ref}
        value={value}
        maxLength={4000}
        rows={3}
        placeholder={
          notes ? "记录剧情分支、触发条件或尚未揭示的秘密…" : "写下玩家进入本章时看到的内容…"
        }
        onChange={(e) => change(e.target.value)}
      />
    </label>
  );
}
function ResourceIcon({ kind }: { kind: Resource["kind"] }) {
  return kind === "地图" ? <Map /> : kind === "人物" ? <UserRound /> : <Search />;
}
type Panel = "目录" | "资源" | "关联资源" | "章节操作" | "玩家预览" | "剧本名称" | Resource;
function Studio() {
  const { isDark, toggleTheme } = usePlatformTheme();
  const [draft, setDraft] = useState(readDraft);
  const [index, setIndex] = useState(0);
  const [dirty, setDirty] = useState(false);
  const [status, setStatus] = useState(draft === sample ? "本地样稿" : "本页已保存");
  const [focus, setFocus] = useState(false);
  const [panel, open] = useState<Panel>();
  const chapter = draft.chapters[index];
  const editor = useRef<HTMLElement>(null);
  const previousScroll = useRef(0);
  const [atNotes, setAtNotes] = useState(false);
  function jump() {
    const area = editor.current!;
    const target = area.querySelector<HTMLTextAreaElement>(
      atNotes ? ".writing textarea" : ".notes textarea",
    )!;
    if (atNotes) area.scrollTop = previousScroll.current;
    else {
      previousScroll.current = area.scrollTop;
      area.querySelector(".notes")?.scrollIntoView({ block: "start" });
    }
    target.focus({ preventScroll: true });
    setAtNotes(!atNotes);
  }
  const close = () => open(undefined);
  const linked = resources.filter((r) => chapter.resources.includes(r.id));
  function update(next: Draft) {
    setDraft(next);
    setStatus("未保存");
    setDirty(true);
  }
  function edit(patch: Partial<Chapter>) {
    update({
      ...draft,
      chapters: draft.chapters.map((c) => (c.id === chapter.id ? { ...c, ...patch } : c)),
    });
  }
  function select(i: number) {
    setIndex(i);
    close();
  }
  useLayoutEffect(() => {
    setAtNotes(false);
    editor.current?.scrollTo(0, 0);
  }, [chapter.id]);
  const save = useCallback(() => {
    try {
      sessionStorage.setItem(storeKey, JSON.stringify(draft));
      setStatus("本页已保存");
      setDirty(false);
    } catch {
      setStatus("保存失败，请复制正文备份");
    }
  }, [draft]);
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
    window.addEventListener("keydown", keys);
    if (dirty) window.addEventListener("beforeunload", warn);
    return () => {
      window.removeEventListener("keydown", keys);
      window.removeEventListener("beforeunload", warn);
    };
  }, [save, dirty, panel]);
  function insert(copy: boolean) {
    const chapters = [...draft.chapters];
    const id = crypto.randomUUID();
    chapters.splice(
      index + 1,
      0,
      copy
        ? { ...chapter, id, title: chapter.title.slice(0, 95) + " · 副本" }
        : { id, title: "新章节", text: "", hostNotes: "", resources: [] },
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
    if (!confirm(`删除「${chapter.title}」及其笔记？其他章节和资源不受影响。`)) return;
    const chapters = draft.chapters.filter((c) => c.id !== chapter.id);
    update({ ...draft, chapters });
    select(Math.min(index, chapters.length - 1));
  }
  function toggle(id: string) {
    edit({
      resources: chapter.resources.includes(id)
        ? chapter.resources.filter((x) => x !== id)
        : [...chapter.resources, id],
    });
  }
  const directory = (
    <>
      <button className="book" onClick={() => open("剧本名称")}>
        <BookOpen />
        <b>{draft.title}</b>
        <Pencil />
      </button>
      <div className="line heading">
        章节目录 <small>{draft.chapters.length} / 50</small>
        <button
          disabled={draft.chapters.length >= 50}
          aria-label="新增章节"
          onClick={() => insert(false)}
        >
          <Plus />
        </button>
      </div>
      <nav aria-label="章节目录">
        {draft.chapters.map((c, i) => (
          <button
            key={c.id}
            aria-current={i === index ? "step" : undefined}
            onClick={() => select(i)}
          >
            <span>{number(i)}</span>
            {c.title || "未命名章节"}
          </button>
        ))}
      </nav>
      <p className="foot">
        本地原型 · 通用团
        <br />
        草稿仅保存在此标签页，关闭后清除。
      </p>
    </>
  );
  const assets = (
    <>
      <div className="line heading">
        本章资源 <small>{linked.length}</small>
        <button aria-label="关联资源" onClick={() => open("关联资源")}>
          <Plus />
        </button>
      </div>
      {linked.length === 0 && (
        <button className="outline" onClick={() => open("关联资源")}>
          从示例库关联资源
        </button>
      )}
      {(["地图", "人物", "线索"] as const).map((kind) => {
        const group = linked.filter((r) => r.kind === kind);
        return (
          group.length > 0 && (
            <section key={kind}>
              <h3>
                <ResourceIcon kind={kind} />
                {kind}
              </h3>
              {group.map((r) => (
                <button key={r.id} className="resource" onClick={() => open(r)}>
                  {kind === "地图" && <MapImage id={r.id} />}
                  <span className="line">
                    {r.name}
                    <ChevronRight />
                  </span>
                </button>
              ))}
            </section>
          )
        );
      })}
      <p className="foot">
        <LockKeyhole size={14} /> 示例资源仅在编辑时显示。
      </p>
    </>
  );
  return (
    <div
      className="agency-workspace studio"
      data-platform-theme={isDark ? "dark" : "light"}
      data-focus={focus}
    >
      <header className="bar">
        <a href="/workspace" title="返回模块大厅" aria-label="返回模块大厅">
          <ArrowLeft />
          <img src={logo} alt="" />
          <strong>AgencyOS</strong>
        </a>
        <b>剧本工作室</b>
        <span className="status" role="status" title="此原型仅保存在当前标签页，关闭后清除">
          {dirty && <i />}
          {status}
        </span>
        <button
          className="theme"
          aria-label={isDark ? "切换日间模式" : "切换夜间模式"}
          onClick={toggleTheme}
        >
          {isDark ? <Sun /> : <Moon />}
        </button>
        <button className="outline" aria-label="玩家预览" onClick={() => open("玩家预览")}>
          <Eye />
          <span>玩家预览</span>
        </button>
        <button className="primary" title="保存到本标签页 (Ctrl / ⌘ + S)" onClick={save}>
          <Save />
          保存草稿
        </button>
      </header>
      <div className="workspace">
        <aside className="directory">{directory}</aside>
        <main ref={editor}>
          <div className="paper">
            <div className="tools">
              <button className="show-index" onClick={() => open("目录")}>
                <List />
                目录
              </button>
              <span className="chapter-n">第 {number(index)} 章</span>
              <button className="jump" onClick={jump} title={atNotes ? "返回正文" : "跳到笔记"}>
                {atNotes ? <BookOpen /> : <LockKeyhole />}
                {atNotes ? "返回正文" : "跳到笔记"}
              </button>
              <button className="focus" aria-pressed={focus} onClick={() => setFocus(!focus)}>
                <Focus />
                {focus ? "退出专注" : "专注"}
              </button>
              <button className="show-assets" onClick={() => open("资源")}>
                <FolderOpen />
                资源
              </button>
              <button onClick={() => open("章节操作")} aria-label="章节操作">
                <Ellipsis />
              </button>
            </div>
            <input
              className="title"
              aria-label="章节标题"
              placeholder="填写章节标题"
              maxLength={100}
              value={chapter.title}
              onChange={(e) => edit({ title: e.target.value })}
            />
            <Writing value={chapter.text} change={(text) => edit({ text })} />
            <Writing notes value={chapter.hostNotes} change={(hostNotes) => edit({ hostNotes })} />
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
          </div>
        </main>
        <aside className="assets">{assets}</aside>
      </div>
      {panel === "玩家预览" && (
        <Modal side="preview" title="玩家预览" close={close}>
          <article>
            <h1>{chapter.title}</h1>
            <p>{chapter.text || "本章暂无公开描述。"}</p>
          </article>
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
          <button disabled={draft.chapters.length >= 50} onClick={() => insert(true)}>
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
        <Modal title="关联资源 · 示例库" close={close}>
          {resources.map((r) => (
            <button
              className="choice"
              aria-pressed={chapter.resources.includes(r.id)}
              key={r.id}
              onClick={() => toggle(r.id)}
            >
              <ResourceIcon kind={r.kind} />
              {r.name}
              {chapter.resources.includes(r.id) && <Check />}
            </button>
          ))}
          <button className="primary" onClick={close}>
            完成
          </button>
        </Modal>
      )}
      {typeof panel === "object" && (
        <Modal title={panel.name} close={close}>
          <div className="detail">
            {panel.kind === "地图" ? <MapImage id={panel.id} /> : <FileText />}
            <p>{panel.detail}</p>
            <button
              className="outline"
              onClick={() => {
                toggle(panel.id);
                close();
              }}
            >
              解除本章关联
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<Studio />);
