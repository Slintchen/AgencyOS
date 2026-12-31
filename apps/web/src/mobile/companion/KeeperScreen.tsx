import { useEffect, useRef, useState } from "react";
import { useAuth } from "../../Auth";
import { isCurrentSession } from "../../api";
import { createStudioChapterPoll } from "../../coc7/StudioChapter";
import type { Handbook } from "../../coc7/handbookView";
import { useCoc } from "../../coc7/shared";
import type { Scenario } from "../../coc7/types";
import { usePlatform } from "../../platform/PlatformProvider";
import { HostChapterRules } from "../../platform/chapter-rules";
import { isCocScenarioKeeper } from "../../platform/permissions";
import { studioLaunch } from "../../platform/versions";
import "./keeperScreen.css";

type Props = { scenario: Scenario; npcRevision?: number; locked?: boolean };
const sections = ["主持手册", "NPC 档案", "主持笔记"] as const;
type Section = (typeof sections)[number];
type Poll = ReturnType<typeof createStudioChapterPoll>;
type Reading = Parameters<Parameters<Poll>[0]>[0];

// The shell's lock only controls writes. Even unlocked, this screen has no table actions.
export default function KeeperScreen({ scenario, npcRevision }: Props) {
  const { user, sessionGen } = useAuth();
  if (
    scenario.status !== "active" ||
    !isCocScenarioKeeper(scenario, user?.id) ||
    !isCurrentSession(sessionGen)
  )
    return null;
  return (
    <Desk
      key={`${sessionGen}:${scenario.keeperId}:${scenario.id}`}
      scenario={scenario}
      npcRevision={npcRevision}
      session={sessionGen}
    />
  );
}

function Desk({ scenario, npcRevision, session }: Props & { session: number }) {
  const [section, select] = useState<Section>("主持手册");
  const scroll = useRef<HTMLDivElement>(null);
  const { moduleById, hasCapability } = usePlatform();
  const coc = moduleById("coc7");
  const available = scenario.hasScenario === true && studioLaunch(coc, hasCapability) === "module";
  const handbook = !!coc?.capabilities.includes("coc7.studio-handbook-v1");
  const notes = section === "主持笔记";
  return (
    <section className="keeper-screen" aria-label="守密人专属资料">
      <nav aria-label="主持资料">
        {sections.map((name) => (
          <button
            type="button"
            key={name}
            aria-pressed={section === name}
            onClick={() => {
              select(name);
              if (scroll.current) scroll.current.scrollTop = 0;
            }}
          >
            {name}
          </button>
        ))}
      </nav>
      <div className="ks-scroll" ref={scroll}>
        <div className="ks-title">
          <strong>{scenario.title}</strong>
          <span>仅守密人可见</span>
        </div>
        {section === "NPC 档案" ? (
          <Cast key={npcRevision} id={scenario.id} />
        ) : (
          <div className={notes ? "ks-notes" : undefined}>
            {notes && (
              <article>
                <h3>团桌私密笔记</h3>
                <p>{scenario.keeperNotes || "暂无团桌笔记。"}</p>
              </article>
            )}
            {available ? (
              <Chapters
                key={String(handbook)}
                id={scenario.id}
                session={session}
                handbook={handbook}
                notes={notes}
              />
            ) : (
              !notes && (
                <article>
                  <h3>调查简介</h3>
                  <p>{scenario.summary || "暂无简介。"}</p>
                  <small>
                    {scenario.hasScenario ? "当前模块暂不支持读取章节。" : "本桌未绑定工作室剧本。"}
                  </small>
                </article>
              )
            )}
          </div>
        )}
      </div>
    </section>
  );
}

function Chapters({
  id,
  session,
  handbook,
  notes,
}: {
  id: string;
  session: number;
  handbook: boolean;
  notes: boolean;
}) {
  const [reading, setReading] = useState<Reading>();
  const [preview, setPreview] = useState<{ id: string; version: number }>();
  useEffect(() => {
    // Leave `active` unset: the existing reader refuses chapter changes even for the keeper.
    const poll = createStudioChapterPoll({ tableId: id, keeper: true, session, handbook });
    return poll(setReading);
  }, [id, session, handbook]);
  if (!reading) return <p role="status">正在读取章节…</p>;
  if ("error" in reading)
    return (
      <div role="alert">
        <p>{reading.error}</p>
        {reading.retry ? (
          <button type="button" onClick={reading.retry}>
            重新读取
          </button>
        ) : (
          "稍后自动重试。"
        )}
      </div>
    );
  const { book, source } = reading;
  const page =
    book && preview?.version === book.version
      ? (book.chapters.find((chapter) => chapter.id === preview.id) ?? book.current)
      : book?.current;
  const isPreview = !!page && page.id !== book?.current.id;
  return (
    <article>
      {source && (
        <small>
          {source.title} · r{source.revision}
        </small>
      )}
      {book && book.chapters.length > 1 && (
        <div className="ks-picker">
          <select
            aria-label="章节预览（不切换团桌进度）"
            value={page?.id}
            onChange={(event) => setPreview({ id: event.target.value, version: book.version })}
          >
            {book.chapters.map((chapter, index) => (
              <option key={chapter.id} value={chapter.id}>
                {index + 1} · {chapter.title}
                {chapter.id === book.current.id ? "（当前）" : ""}
              </option>
            ))}
          </select>
          {isPreview && (
            <button type="button" onClick={() => setPreview(undefined)}>
              回到当前章
            </button>
          )}
        </div>
      )}
      <h3 aria-live="polite">
        {isPreview ? "本机预览" : "当前章"} · {page?.title ?? reading.title}
      </h3>
      {notes ? (
        <>
          <strong>章节笔记</strong>
          <p>{(page?.notes ?? source?.notes) || "本章暂无主持笔记。"}</p>
          <Resources items={page?.secrets} title="未公开资料" />
          <HostChapterRules rules={page?.rules} />
        </>
      ) : (
        <>
          <strong>{isPreview ? "公开正文预览 · 未切章" : "玩家可见"}</strong>
          <p>{(page?.text ?? reading.text) || "本章暂无公开描述。"}</p>
          <Resources items={page?.resources ?? reading.resources} title="公开资料" />
          {!!page?.branches.length && (
            <>
              <h4>剧情分支 · 仅供参考</h4>
              {page.branches.map(({ text, target }, index) => (
                <p key={index}>
                  {text} → {book?.chapters.find((chapter) => chapter.id === target)?.title}
                </p>
              ))}
            </>
          )}
        </>
      )}
    </article>
  );
}

function Resources({ items, title }: { items?: Handbook["current"]["resources"]; title: string }) {
  if (!items?.length) return null;
  return (
    <>
      <h4>{title}</h4>
      {items.map(({ id, name, detail, kind }) => (
        <details key={id}>
          <summary>
            {kind} · {name}
          </summary>
          <p>{detail || "暂无说明。"}</p>
        </details>
      ))}
    </>
  );
}

type Npc = {
  id: string;
  name: string;
  description: string;
  notes: string;
  hp?: number;
  hpMax?: number;
  san?: number;
  mp?: number;
  stats: Record<string, number>;
  skills: { name: string; value: number }[];
  weapons: { name: string; damage: string }[];
};

function Cast({ id }: { id: string }) {
  const { data, error, refused, refresh } = useCoc<Npc[]>(
    `/scenarios/${encodeURIComponent(id)}/npcs`,
  );
  if (refused) return <p role="alert">已无法读取本桌 NPC 档案。</p>;
  return (
    <>
      <div className="ks-picker">
        <strong>NPC 档案{data && ` · ${data.length}`}</strong>
        <button type="button" onClick={() => void refresh()}>
          刷新档案
        </button>
      </div>
      {error ? (
        <p role="alert">读取失败，请刷新档案。{data && "当前显示上次读取的资料。"}</p>
      ) : !data ? (
        <p role="status">正在读取档案…</p>
      ) : (
        !data.length && <p>本桌暂无 NPC。</p>
      )}
      <div className="ks-cast">
        {data?.map((npc) => (
          <details key={npc.id}>
            <summary>{npc.name}</summary>
            <p>{npc.description || "暂无人物描述。"}</p>
            <strong>
              HP {npc.hp ?? "—"}
              {npc.hpMax != null && `/${npc.hpMax}`} · SAN {npc.san ?? "—"} · MP {npc.mp ?? "—"}
            </strong>
            <p>
              {Object.entries(npc.stats ?? {})
                .map(([name, value]) => `${name} ${value}`)
                .join(" · ")}
            </p>
            {!!npc.skills?.length && (
              <p>技能：{npc.skills.map(({ name, value }) => `${name} ${value}`).join(" · ")}</p>
            )}
            {!!npc.weapons?.length && (
              <p>武器：{npc.weapons.map(({ name, damage }) => `${name} ${damage}`).join(" · ")}</p>
            )}
            {npc.notes && <p className="ks-notes">私密笔记：{npc.notes}</p>}
          </details>
        ))}
      </div>
    </>
  );
}
