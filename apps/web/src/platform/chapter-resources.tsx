import * as React from "react";
import { chapterRuleReader, HostChapterRules, type ChapterRules } from "./chapter-rules";
import type { GenericTableStatus } from "./types";

type Resource = { id: string; kind: "地图" | "人物" | "线索"; name: string; detail: string };
type Heading = { id: string; title: string };
type BoundMap = { id: string; name: string; scenes: number; events: number; slots: number };
export type ChapterView = Heading & {
  text: string;
  resources: Resource[];
  host?: {
    edition?: { title: string; revision: number };
    notes: string;
    secrets: Resource[];
    rules?: ChapterRules;
    maps: BoundMap[];
    version: number;
    chapters: Heading[];
  };
};

function check(valid: unknown): asserts valid {
  if (!valid) throw new Error("章节数据不完整，请重新读取。");
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function heading(value: unknown): Heading {
  check(record(value) && typeof value.id === "string" && typeof value.title === "string");
  return { id: value.id, title: value.title };
}

function resource(value: unknown): Resource {
  check(record(value));
  const { id, kind, name, detail } = value;
  check(
    typeof id === "string" &&
      (kind === "人物" || kind === "线索" || kind === "地图") &&
      typeof name === "string" &&
      typeof detail === "string",
  );
  return { id, kind, name, detail };
}

// The server's public projection is authoritative, even for the host. Never derive
// player-facing fields from a release or keep templates in React state.
export function chapterView(data: unknown, host: boolean): ChapterView {
  check(record(data) && record(data.chapter));
  const { text, resources = [] } = data.chapter;
  check(typeof text === "string" && Array.isArray(resources));
  const view = { ...heading(data.chapter), text, resources: resources.map(resource) };
  if (!host || data.release === undefined) return view;

  const { release, version } = data;
  check(
    record(release) && typeof version === "number" && Number.isSafeInteger(version) && version >= 0,
  );
  const { title, revision, chapters, library = [] } = release;
  // A release revision is fixed; version is the table's changing progress counter.
  const edition =
    typeof title === "string" &&
    title.trim() &&
    typeof revision === "number" &&
    Number.isSafeInteger(revision) &&
    revision > 0
      ? { title, revision }
      : undefined;
  check(Array.isArray(chapters) && Array.isArray(library));
  const current: unknown = chapters.find((c) => c?.id === view.id);
  check(record(current) && typeof current.hostNotes === "string");
  const { resources: bindings = [] } = current;
  check(Array.isArray(bindings));
  const byId = new Map(library.map((r) => [r?.id, r]));
  const visible = new Set(view.resources.map((r) => r.id));
  const secrets: Resource[] = [];
  const maps: BoundMap[] = [];
  for (const id of bindings) {
    const item: unknown = byId.get(id);
    check(record(item));
    const entry = resource(item);
    if (!visible.has(entry.id)) secrets.push(entry);
    if (entry.kind !== "地图" || item.setup === undefined) continue;
    check(record(item.setup));
    const { scenes, events, slots } = item.setup;
    check(Array.isArray(scenes) && Array.isArray(events) && Array.isArray(slots));
    maps.push({
      id,
      name: entry.name,
      scenes: scenes.length,
      events: events.length,
      slots: slots.length,
    });
  }
  const rules = chapterRuleReader(release)?.(current, byId);
  return {
    ...view,
    host: {
      ...(edition && { edition }),
      notes: current.hostNotes,
      secrets,
      ...(rules && { rules }),
      maps,
      version,
      chapters: chapters.map(heading),
    },
  };
}

function Resources({ items }: { items: Resource[] }) {
  return (
    <dl className="chapter-list">
      {items.map((r) => (
        <React.Fragment key={r.id}>
          <dt>
            <span className="p-badge">{r.kind}</span> {r.name}
          </dt>
          <dd>{r.detail || "暂无说明。"}</dd>
        </React.Fragment>
      ))}
    </dl>
  );
}

type ContentProps = {
  current: ChapterView;
  status: GenericTableStatus;
  change?: (chapterId: string, version: number) => void;
  openMap?: () => void;
};

export function ChapterContent({ current, status, change, openMap }: ContentProps) {
  const { host } = current;
  return (
    <div className="chapter-body">
      <section>
        <h3>玩家可见</h3>
        <p className="chapter-text">{current.text || "本章暂无公开描述。"}</p>
        {current.resources.length > 0 && <Resources items={current.resources} />}
      </section>
      {host && (
        <section className="chapter-private">
          <h3>主持笔记与秘密 · 仅主持可见</h3>
          {host.edition && (
            <p>
              本桌固定版本：{host.edition.title} · r{host.edition.revision}
            </p>
          )}
          <p className="chapter-text">{host.notes || "本章暂无主持笔记。"}</p>
          {host.secrets.length > 0 && <Resources items={host.secrets} />}
          <HostChapterRules rules={host.rules} />
          {host.maps.length > 0 && (
            <div className="chapter-maps">
              <h4>本章绑定的地图快照</h4>
              {host.maps.map(({ id, name, scenes, events, slots }) => (
                <p key={id}>
                  <strong>{name}</strong> · {scenes} 个场景 · {events} 个事件 ·{" "}
                  {slots ? `需 ${slots} 张不同的本桌玩家角色卡` : "无预设角色位"}
                </p>
              ))}
              {status !== "recruiting" ? (
                <p>仅招募中可载入地图，切换章节不会替换桌上的地图和事件。</p>
              ) : openMap ? (
                <>
                  <p>
                    招募中可在地图侧栏选择「发布地图与事件」→「当前章节」，核对角色位后确认替换。
                    手机横屏时，请先点「切换侧栏」展开。
                  </p>
                  <button type="button" className="p-btn small" onClick={openMap}>
                    打开地图侧栏
                  </button>
                </>
              ) : (
                <p>当前环境不支持载入章节地图，请检查模块与平台能力。</p>
              )}
            </div>
          )}
          {status === "active" && host.chapters.length > 1 && change && (
            <form
              key={host.version}
              className="chapter-switch"
              onSubmit={(event) => {
                event.preventDefault();
                const id = new FormData(event.currentTarget).get("chapterId");
                if (
                  typeof id === "string" &&
                  id !== current.id &&
                  host.chapters.some((c) => c.id === id)
                )
                  change(id, host.version);
              }}
            >
              <p>切换后，玩家将看到目标章节的正文和公开资源。</p>
              <select
                className="p-select"
                name="chapterId"
                aria-label="目标章节"
                required
                defaultValue=""
              >
                <option value="" disabled>
                  请选择目标章节
                </option>
                {host.chapters.map(
                  (c, index) =>
                    c.id !== current.id && (
                      <option key={c.id} value={c.id}>
                        {index + 1} · {c.title}
                      </option>
                    ),
                )}
              </select>
              <button type="submit" className="p-btn small">
                切换章节
              </button>
            </form>
          )}
        </section>
      )}
    </div>
  );
}
