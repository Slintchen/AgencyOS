import * as React from "react";
import { api, isCurrentSession, onSessionChange, sessionGeneration } from "../api";
import { HandbookDelivery, useHandbookResources } from "./HandbookClues";
import type { HandbookActionsProps } from "./handbookView";
import { useHandbookWrite } from "./handbookWrites";

type Person = HandbookActionsProps["resources"][number];
type Npc = { id: string; name: string; hp?: number; hpMax?: number };
type Draft =
  { mode: "link"; npcId: string } | { mode: "create"; name: string; description: string };

export function HandbookActions(props: HandbookActionsProps) {
  const session = React.useSyncExternalStore(onSessionChange, sessionGeneration, sessionGeneration);
  if (session !== props.session) return null;
  const people = props.resources.filter((r) => r.kind === "人物");
  return (
    <React.Fragment key={JSON.stringify([session, props.tableId, props.chapterId, props.version])}>
      <Narration {...props} />
      {people.length > 0 && <Cast {...props} resources={people} />}
      <HandbookDelivery {...props} />
    </React.Fragment>
  );
}

function Feedback({
  write,
  close,
}: {
  write: ReturnType<typeof useHandbookWrite>;
  close: () => void;
}) {
  if (write.busy) return <small role="status">正在提交…</small>;
  return (
    <>
      {write.error && <small role="alert">{write.error}</small>}
      {write.pending && (
        <div className="abyss-actions">
          <button type="button" onClick={() => void write.retry()}>
            按原请求重试
          </button>
          <button type="button" onClick={close}>
            已核对，清除待确认项
          </button>
          <small>清除不会撤销已经生效的操作。</small>
        </div>
      )}
    </>
  );
}

export function narrationProblem(text: string) {
  if (!text.trim()) return "本章没有公开正文，无法朗读。";
  if (text.length > 6000) return "本章公开正文超过 6000 字，无法朗读。不会截断或拆分发送。";
  return "";
}

function Narration(props: HandbookActionsProps) {
  const [preview, setPreview] = React.useState(false);
  const [sent, setSent] = React.useState(false);
  const write = useHandbookWrite<{ messageId: string }>(
    props,
    "narrate",
    () => {
      setPreview(false);
      setSent(true);
    },
    () => setPreview(false),
  );
  function close() {
    write.discard();
    setPreview(false);
  }
  const problem = narrationProblem(props.text);
  return (
    <section className="abyss-handbook-action" aria-label="本章朗读">
      {problem ? (
        <small>{problem}</small>
      ) : preview ? (
        <>
          <strong>全桌旁白 · 本章公开正文</strong>
          <div className="abyss-handbook-copy">{props.text}</div>
          <small className="abyss-handbook-warning">
            全桌及旁观者可见，内容会保留在聊天记录中，可随记录导出。已看到的信息无法收回。
          </small>
          {!write.busy && !write.pending && (
            <div className="abyss-actions">
              <button type="button" className="abyss-primary" onClick={() => void write.submit({})}>
                确认全桌朗读
              </button>
              <button type="button" onClick={close}>
                取消
              </button>
            </div>
          )}
        </>
      ) : (
        <div className="abyss-actions">
          <button
            type="button"
            onClick={() => {
              write.discard();
              setSent(false);
              setPreview(true);
            }}
          >
            预览朗读
          </button>
          {sent && <small role="status">已将本章正文发到全桌聊天。</small>}
        </div>
      )}
      <Feedback write={write} close={close} />
    </section>
  );
}

// Only retain the minimum roster needed to select an NPC and recognise an injured one.
export async function readHandbookNpcs(
  { tableId, session }: Pick<HandbookActionsProps, "tableId" | "session">,
  signal: AbortSignal,
) {
  if (signal.aborted || !isCurrentSession(session)) return;
  const rows = await api<(Npc & { scenarioId: string })[]>(
    `/coc7/scenarios/${encodeURIComponent(tableId)}/npcs`,
    { cache: "no-store", signal },
  );
  if (signal.aborted || !isCurrentSession(session)) return;
  return rows
    .filter((n) => n.scenarioId === tableId)
    .map(({ id, name, hp, hpMax }) => ({ id, name, hp, hpMax }));
}

function Cast(props: HandbookActionsProps) {
  const { tableId, session } = props;
  const { npcs, refresh, error } = useHandbookResources();
  const [roster, setRoster] = React.useState<Npc[]>();
  const [failed, setFailed] = React.useState(false);
  const [generation, reload] = React.useReducer((n) => n + 1, 0);
  const allowed = !!npcs;
  React.useEffect(() => {
    if (!allowed) return;
    const controller = new AbortController();
    const { signal } = controller;
    setFailed(false);
    void readHandbookNpcs({ tableId, session }, signal)
      .then((rows) => {
        if (rows && !signal.aborted && isCurrentSession(session)) setRoster(rows);
      })
      .catch(() => {
        if (signal.aborted || !isCurrentSession(session)) return;
        setRoster(undefined);
        setFailed(true);
      });
    return () => controller.abort();
  }, [allowed, generation, session, tableId]);
  function update() {
    refresh();
    reload();
  }
  return (
    <section className="abyss-handbook-action" aria-label="本章人物">
      <div className="abyss-actions">
        <strong>本章人物 · {props.resources.length}</strong>
        <button type="button" onClick={update}>
          刷新 NPC 档案
        </button>
      </div>
      {failed || error ? (
        <small role="alert">无法读取本桌 NPC 或关联记录。请刷新后重试。</small>
      ) : !roster || !npcs ? (
        <small role="status">正在读取本桌 NPC 与关联记录…</small>
      ) : null}
      {props.resources.map((person) => (
        <PersonCard
          key={person.id}
          scope={props}
          person={person}
          roster={npcs && !error ? roster : undefined}
          binding={npcs?.find((b) => b.resourceId === person.id)?.npcId}
          update={update}
        />
      ))}
    </section>
  );
}

function npcLabel(npc: Npc) {
  if (npc.hp === undefined) return npc.name;
  return `${npc.name} · HP ${npc.hp}${npc.hpMax === undefined ? "" : `/${npc.hpMax}`}`;
}

export function npcFields(resourceId: string, draft: Draft, roster: Npc[]) {
  if (draft.mode === "link") {
    if (!roster.some((n) => n.id === draft.npcId)) return;
    return { mode: draft.mode, resourceId, npcId: draft.npcId };
  }
  const name = draft.name.trim();
  const description = draft.description.trim();
  if (!name || name.length > 80 || description.length > 6000) return;
  return { mode: draft.mode, resourceId, name, ...(description && { description }) };
}

function PersonCard({
  scope,
  person,
  roster,
  binding,
  update,
}: {
  scope: HandbookActionsProps;
  person: Person;
  roster?: Npc[];
  binding?: string;
  update: () => void;
}) {
  const [draft, edit] = React.useState<Draft>();
  const [saved, setSaved] = React.useState<string>();
  const write = useHandbookWrite<{ npcId: string }>(
    scope,
    "npcs",
    ({ npcId }) => {
      setSaved(npcId);
      edit(undefined);
      update();
      scope.refresh();
    },
    () => {
      edit(undefined);
      update();
    },
  );
  function close() {
    write.discard();
    edit(undefined);
  }
  const locked = write.busy || write.pending;
  const boundId = binding ?? saved;
  const bound = roster?.find((n) => n.id === boundId);
  const fields = roster && draft && npcFields(person.id, draft, roster);
  return (
    <details>
      <summary>人物 · {person.name}</summary>
      <div className="abyss-handbook-person">
        <div className="abyss-handbook-copy">{person.detail || "暂无说明。"}</div>
        {boundId ? (
          <small role="status">
            已关联：{bound ? npcLabel(bound) : "本桌 NPC（档案暂不可读）"}
            。跨章沿用，不重置伤势或装备。
          </small>
        ) : draft ? (
          <>
            {draft.mode === "link" ? (
              <label>
                选择本桌 NPC
                <select
                  value={draft.npcId}
                  disabled={locked || !roster}
                  onChange={(e) => edit({ ...draft, npcId: e.target.value })}
                >
                  <option value="">请选择 NPC</option>
                  {roster?.map((npc) => (
                    <option key={npc.id} value={npc.id}>
                      {npcLabel(npc)}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <>
                <label>
                  NPC 姓名
                  <input
                    autoComplete="off"
                    value={draft.name}
                    disabled={locked}
                    onChange={(e) => edit({ ...draft, name: e.target.value })}
                  />
                </label>
                <label>
                  NPC 说明
                  <textarea
                    autoComplete="off"
                    rows={3}
                    placeholder="可留空，不会自动复制人物原稿。"
                    value={draft.description}
                    disabled={locked}
                    onChange={(e) => edit({ ...draft, description: e.target.value })}
                  />
                </label>
                {!fields && roster && <small>请填写 1–80 字的姓名，说明最多 6000 字。</small>}
              </>
            )}
            <small className="abyss-handbook-warning">
              旁观 GM 也可能看到 NPC
              档案。请核对姓名和说明，不要填入私密内容。关联后跨章沿用，不覆盖现有资料。
            </small>
            {!locked && (
              <div className="abyss-actions">
                <button
                  type="button"
                  disabled={!fields}
                  onClick={() => fields && void write.submit(fields)}
                >
                  {draft.mode === "link" ? "确认关联" : "确认创建并关联"}
                </button>
                <button type="button" onClick={close}>
                  取消
                </button>
              </div>
            )}
          </>
        ) : roster ? (
          <div className="abyss-actions">
            <button
              type="button"
              disabled={!roster.length}
              onClick={() => edit({ mode: "link", npcId: "" })}
            >
              关联本桌 NPC
            </button>
            <button
              type="button"
              onClick={() => edit({ mode: "create", name: person.name, description: "" })}
            >
              创建本桌 NPC
            </button>
          </div>
        ) : null}
        <Feedback write={write} close={close} />
      </div>
    </details>
  );
}
