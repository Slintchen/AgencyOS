import * as React from "react";
import { HostChapterRules } from "../platform/chapter-rules";
import { canChangeChapter, type ChapterChange, type Handbook } from "./handbookView";

type Selection = ChapterChange & { confirming: boolean };
type Props = {
  book: Handbook;
  active: boolean;
  change: (target: ChapterChange) => void;
  children: React.ReactNode;
};

type Navigation = { selection?: Selection; select: (page?: Selection) => void };

function Resources({ items }: { items: Handbook["current"]["resources"] }) {
  if (!items.length) return null;
  return (
    <dl className="abyss-handbook-resources">
      {items.map(({ id, kind, name, detail }) => (
        <React.Fragment key={id}>
          <dt>
            {kind} · {name}
          </dt>
          <dd>{detail || "暂无说明。"}</dd>
        </React.Fragment>
      ))}
    </dl>
  );
}

export function HandbookPages({
  book,
  active,
  selection,
  select,
  change,
  children,
}: Props & Navigation) {
  const { current, chapters, edition, version } = book;
  const preview = !!selection && canChangeChapter(book, selection);
  const page = preview ? chapters.find(({ id }) => id === selection.chapterId)! : current;
  const index = chapters.indexOf(page);
  const panel = React.useRef<HTMLDivElement>(null);
  const text = React.useRef<HTMLElement>(null);
  const notes = React.useRef<HTMLElement>(null);
  const actions = React.useRef<HTMLDivElement>(null);
  function jump(target: HTMLElement | null) {
    const drawer = target?.closest(".field-drawer #field-story");
    if (!target || !drawer) return;
    target.focus({ preventScroll: true });
    // scrollIntoView would also move the journal and its header above the viewport.
    drawer.scrollTop += target.getBoundingClientRect().top - drawer.getBoundingClientRect().top - 8;
  }
  function visit(chapterId: string) {
    select(chapterId === current.id ? undefined : { chapterId, version, confirming: false });
    if (panel.current) panel.current.scrollTop = 0;
    const drawer = panel.current?.closest(".field-drawer #field-story");
    if (drawer) drawer.scrollTop = 0;
  }
  return (
    <div className="abyss-handbook" ref={panel}>
      <div className="abyss-handbook-index">
        <header>
          <small>{edition.title}</small>
          <strong aria-live="polite">
            r{edition.revision} · 当前章节：{current.title}
          </strong>
          {!active && <span>调查已封存 · 只读</span>}
        </header>
        {selection && !preview && <p role="status">进度已变化，已返回当前章。请重新选择并确认。</p>}
        {chapters.length > 1 && (
          <nav aria-label="章节与分支">
            <label>
              章节目录 · 仅预览
              <select aria-label="章节目录" value={page.id} onChange={(e) => visit(e.target.value)}>
                {chapters.map(({ id, title }, i) => (
                  <option value={id} key={id}>
                    {i + 1} · {title}
                    {id === current.id ? "（当前）" : ""}
                  </option>
                ))}
              </select>
            </label>
            <div className="abyss-handbook-row">
              <button type="button" disabled={!index} onClick={() => visit(chapters[index - 1].id)}>
                上一章
              </button>
              <button
                type="button"
                disabled={index === chapters.length - 1}
                onClick={() => visit(chapters[index + 1].id)}
              >
                下一章
              </button>
              {preview && (
                <button type="button" onClick={() => visit(current.id)}>
                  返回当前章
                </button>
              )}
            </div>
          </nav>
        )}
        <div className="abyss-handbook-links">
          <button type="button" onClick={() => jump(text.current)}>
            正文
          </button>
          <button type="button" onClick={() => jump(notes.current)}>
            主持笔记
          </button>
          {!preview && active && (
            <button type="button" onClick={() => jump(actions.current)}>
              本章操作
            </button>
          )}
        </div>
      </div>
      <div className="abyss-handbook-content">
        <section ref={text} tabIndex={-1} className="abyss-handbook-page" key={page.id}>
          {preview && <h3 aria-live="polite">仅预览：{page.title}</h3>}
          <strong>{preview ? "切章后玩家可见" : "玩家可见"}</strong>
          <p>{page.text || "本章暂无公开描述。"}</p>
          <Resources items={page.resources} />
          {preview &&
            active &&
            (selection.confirming ? (
              <div className="abyss-handbook-confirm" role="group" aria-label="确认切章">
                <strong>
                  从「{current.title}」切换到「{page.title}」？
                </strong>
                <p>全桌玩家将看到上方正文和公开资源。不会自动朗读、换图或发放线索。</p>
                <div className="abyss-handbook-row">
                  <button
                    type="button"
                    className="abyss-primary"
                    onClick={() => {
                      select();
                      change({ chapterId: page.id, version });
                    }}
                  >
                    确认切章
                  </button>
                  <button type="button" onClick={() => select({ ...selection, confirming: false })}>
                    取消
                  </button>
                </div>
              </div>
            ) : (
              <button type="button" onClick={() => select({ ...selection, confirming: true })}>
                切换到此章
              </button>
            ))}
          <section ref={notes} tabIndex={-1} className="abyss-handbook-private">
            <strong>主持笔记 · 仅守密人可见</strong>
            <p>{page.notes || "本章暂无主持笔记。"}</p>
            <Resources items={page.secrets} />
            <HostChapterRules rules={page.rules} />
            {page.branches.map(({ text, target }, i) => (
              <button
                key={i}
                type="button"
                disabled={target === page.id}
                onClick={() => visit(target)}
              >
                预览分支：{text || chapters.find(({ id }) => id === target)?.title}
              </button>
            ))}
          </section>
        </section>
        {!preview && (
          <div key={version} ref={actions} tabIndex={-1}>
            {children}
          </div>
        )}
      </div>
    </div>
  );
}

export function HostHandbook(props: Props) {
  const [selection, select] = React.useState<Selection>();
  return <HandbookPages {...props} selection={selection} select={select} />;
}
