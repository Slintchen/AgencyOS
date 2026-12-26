import { useEffect, useRef, useState } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { ArrowUp, ArrowDown, Trash2, LockKeyhole, Eye, Plus } from "lucide-react";
import { AdaptationEditor } from "./AdaptationEditor";
import {
  block,
  kinds,
  visible,
  type Block,
  type Chapter,
  type PlayerChapter,
  type Kind,
  type RuleTag,
} from "./local";
export function Render({ text }: { text: string }) {
  return (
    <div className="markdown">
      <Markdown
        remarkPlugins={[remarkGfm]}
        skipHtml
        components={{
          img: ({ alt }) => <span>[{alt || "外部图片已阻止"}]</span>,
          a: ({ href, children }) =>
            href && /^https?:\/\//i.test(href) ? (
              <a href={href} target="_blank" rel="noreferrer">
                {children}
              </a>
            ) : (
              <span>{children}</span>
            ),
        }}
      >
        {text}
      </Markdown>
    </div>
  );
}
export function Player({
  first,
  chapters,
  resolveChoice,
}: {
  first: number;
  chapters: PlayerChapter[];
  resolveChoice: (chapterId: string, blockId: string) => number;
}) {
  const [current, go] = useState(chapters[first]);
  return (
    <article>
      <h1>{current.title}</h1>
      {!current.blocks.length && !current.resources?.length && <p>本章暂无公开内容。</p>}
      {current.blocks.map((b) => {
        if (b.kind === "分支选择") {
          const next = chapters[resolveChoice(current.id, b.id)];
          return next ? (
            <button
              key={b.id}
              className="outline"
              onClick={() => {
                go(next);
                document.querySelector("dialog.preview")?.scrollTo(0, 0);
              }}
            >
              {b.text || "继续"}
            </button>
          ) : null;
        }
        return <Render key={b.id} text={b.text} />;
      })}
      {!!current.resources?.length && (
        <section className="player-resources" aria-label="本章公开资源">
          <h2>本章公开资源</h2>
          {current.resources.map((resource) => (
            <div key={resource.id}>
              <h3>
                <small>{resource.kind}</small>
                {resource.name}
              </h3>
              {resource.detail && <p>{resource.detail}</p>}
            </div>
          ))}
        </section>
      )}
    </article>
  );
}
export function Text({
  name,
  value,
  change,
}: {
  name: string;
  value: string;
  change: (s: string) => void;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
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
    <textarea
      ref={ref}
      aria-label={name}
      placeholder="输入纯文本或 Markdown…"
      value={value}
      rows={3}
      onChange={(e) => change(e.target.value)}
    />
  );
}
export function Blocks({
  chapter,
  chapters,
  rules,
  change,
}: {
  chapter: Chapter;
  chapters: Chapter[];
  rules: RuleTag[];
  change: (blocks: Block[]) => void;
}) {
  const [kind, setKind] = useState<Kind>("公开描述");
  const [preview, show] = useState(false);
  const rows = chapter.blocks;
  function patch(b: Block, x: Partial<Block>) {
    change(rows.map((r) => (r === b ? { ...r, ...x } : r)));
  }
  function move(i: number, n: number) {
    const copy = rows.slice();
    copy.splice(i + n, 0, ...copy.splice(i, 1));
    change(copy);
  }
  return (
    <>
      <div className="block-mode">
        <small>纯文本 · Markdown</small>
        <button onClick={() => show(!preview)}>{preview ? "继续编辑" : "排版预览"}</button>
      </div>
      {rows.map((b, i) => {
        const hidden = !visible([b]).length;
        return (
          <div key={b.id} className={"writing" + (hidden ? " notes" : "")}>
            <div className="line">
              {hidden ? <LockKeyhole /> : <Eye />}
              <b>{b.kind}</b>
              <small>{hidden ? "仅主持可见" : "玩家可见"}</small>
              <span className="count">{b.text.length} 字</span>
              {!preview && (
                <div className="block-actions">
                  <button title="上移内容块" disabled={!i} onClick={() => move(i, -1)}>
                    <ArrowUp />
                  </button>
                  <button
                    title="下移内容块"
                    disabled={i === rows.length - 1}
                    onClick={() => move(i, 1)}
                  >
                    <ArrowDown />
                  </button>
                  <button
                    title="删除内容块"
                    disabled={rows.length === 1}
                    onClick={() => {
                      const count = b.adaptations?.length;
                      const prompt = count
                        ? `删除此内容块及其全部 ${count} 版规则适配（包括已解除标记的数据）？此操作无法撤销。`
                        : "删除此内容块？";
                      if ((!count && !b.text) || confirm(prompt))
                        change(rows.filter((r) => r !== b));
                    }}
                  >
                    <Trash2 />
                  </button>
                </div>
              )}
            </div>
            {b.kind === "分支选择" && (
              <select
                aria-label="分支目标章节"
                value={b.target ?? ""}
                onChange={(e) => patch(b, { target: e.target.value })}
              >
                <option value="">请选择目标章节</option>
                {chapters.map((c, i) => (
                  <option key={c.id} value={c.id}>
                    {i + 1} · {c.title}
                  </option>
                ))}
              </select>
            )}
            {preview ? (
              <Render text={b.text} />
            ) : (
              <Text name={b.kind} value={b.text} change={(text) => patch(b, { text })} />
            )}
            {!preview && (
              <AdaptationEditor
                scope="blocks"
                name={`第 ${i + 1} 块 · ${b.kind}`}
                rules={rules}
                value={b.adaptations}
                change={(adaptations) => patch(b, { adaptations })}
              />
            )}
          </div>
        );
      })}
      {!preview && (
        <div className="add-block">
          <select
            value={kind}
            aria-label="内容块类型"
            onChange={(e) => setKind(e.target.value as Kind)}
          >
            {kinds.map((k) => (
              <option key={k}>{k}</option>
            ))}
          </select>
          <button onClick={() => change([...rows, block(kind)])}>
            <Plus />
            添加内容块
          </button>
        </div>
      )}
    </>
  );
}
