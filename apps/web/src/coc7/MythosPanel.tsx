import { useEffect, useState, useSyncExternalStore } from "react";
import { BookOpen } from "lucide-react";
import { api, isCurrentSession, onSessionChange, sessionGeneration } from "../api";
import { CocError, CocModal } from "./shared";
import type { Scenario } from "./types";
import { useTableRefresh } from "./tableEvents";
import { MythosCast, MythosNpcCast, useMythosNpcSession } from "./MythosCast";
import { EntryEditor, EntrySummary } from "./MythosEntries";
import { MythosFeedback, useMythosSession, type MythosSession } from "./MythosSession";
import {
  secretEntry,
  secretFields,
  selectedSecret,
  type MythosSecret,
  type MythosSheet,
} from "./mythos";
import "./mythos.css";

type Props = { scenario: Scenario; me: string; changed: () => void };
type SheetProps = { sheet: MythosSheet; state: MythosSession; readOnly: boolean };

/** This component exists only for a KP who explicitly opened the selected entry. */
function Secret({ state, sheet, entryId, readOnly }: SheetProps & { entryId: string }) {
  const [secret, setSecret] = useState<MythosSecret>();
  const [error, setError] = useState("");
  const { characterId } = sheet;
  const { base } = state;
  useEffect(() => {
    let current = true;
    const session = sessionGeneration();
    void api<{ secrets: MythosSecret[] }>(base + "/secrets", { cache: "no-store" }).then(
      ({ secrets }) => {
        if (!current || !isCurrentSession(session)) return;
        setSecret(selectedSecret(secrets, characterId, entryId));
      },
      (e: Error) => {
        if (current && isCurrentSession(session)) setError(e.message);
      },
    );
    return () => {
      current = false;
    };
  }, [base, characterId, entryId]);
  if (error) return <CocError error={error + " 请收起后重新打开。"} />;
  if (!secret) return <p>正在读取本桌机密…</p>;
  if (readOnly)
    return (
      <div className="mythos-secret">
        {secretFields.map(
          ([field, label]) =>
            secret[field] && (
              <p key={field} className="mythos-notes">
                {label}：{secret[field]}
              </p>
            ),
        )}
        {!secretFields.some(([field]) => secret[field]) && "未记录机密。"}
      </div>
    );
  return (
    <form
      className="mythos-form mythos-secret"
      autoComplete="off"
      onSubmit={(e) => {
        e.preventDefault();
        state.submit("/secrets", secretEntry(new FormData(e.currentTarget), characterId, entryId));
      }}
    >
      <strong>仅本桌 KP 可见 · 不写入人物卡</strong>
      {secretFields.map(([field, label, limit]) => (
        <label key={field}>
          {label}
          {field === "trueName" ? (
            <input name={field} maxLength={limit} defaultValue={secret[field]} />
          ) : (
            <textarea name={field} maxLength={limit} rows={2} defaultValue={secret[field]} />
          )}
        </label>
      ))}
      <button className="abyss-primary" type="submit">
        保存机密
      </button>
    </form>
  );
}

function Investigation({ sheet, state, kp, readOnly }: SheetProps & { kp: boolean }) {
  const [secretId, showSecret] = useState("");
  return (
    <section>
      <div className="mythos-values">
        <strong>{sheet.name}</strong>
        <span>HP {sheet.hp}</span>
        <span>MP {sheet.mp}</span>
        <span>POW {sheet.pow}</span>
        <span>
          SAN {sheet.san}/{sheet.sanMax}
        </span>
        <span>克苏鲁神话 {sheet.mythos}%</span>
      </div>
      {kp && !readOnly && <EntryEditor state={state} sheet={sheet} grant />}
      {!sheet.entries.length && <p className="abyss-muted">尚未记录法术或典籍。</p>}
      {sheet.entries.map((entry) => {
        const verified = sheet.progress.some((p) => p.entryId === entry.id && p.verified);
        const expanded = entry.id === secretId;
        return (
          <article className="mythos-entry" key={entry.id}>
            <EntrySummary entry={entry} />
            {!verified && <p>待本桌 KP 核验</p>}
            {!verified && kp && !readOnly && (
              <EntryEditor state={state} sheet={sheet} existing={entry} grant />
            )}
            {kp && (
              <>
                <button
                  type="button"
                  aria-expanded={expanded}
                  onClick={() => showSecret(expanded ? "" : entry.id)}
                >
                  {expanded ? "收起机密" : "本桌机密"}
                </button>
                {expanded && (
                  <Secret state={state} sheet={sheet} entryId={entry.id} readOnly={readOnly} />
                )}
              </>
            )}
            {verified && (
              <MythosCast
                key={sheet.version}
                sheet={sheet}
                entry={entry}
                kp={kp}
                busy={state.locked}
                readOnly={readOnly}
                submit={(path, body) => {
                  if (!readOnly && (kp || path === "entries")) state.submit("/" + path, body);
                }}
              />
            )}
          </article>
        );
      })}
    </section>
  );
}

export function MythosPanel(props: Props) {
  const generation = useSyncExternalStore(onSessionChange, sessionGeneration, sessionGeneration);
  const { scenario, me } = props;
  return (
    <Panel
      key={`${generation}:${scenario.id}:${me}:${scenario.keeperId}:${scenario.status}`}
      {...props}
    />
  );
}

function Panel({ scenario, me, changed }: Props) {
  const kp = !!me && scenario.keeperId === me;
  const readOnly = scenario.status !== "active";
  const [open, setOpen] = useState(false);
  const [selected, select] = useState("");
  const state = useMythosSession(`/coc7/scenarios/${scenario.id}/mythos`, false, changed);
  const npcSession = useMythosNpcSession(scenario.id, changed);
  const { cards, locked, refresh } = state;
  const sheet = cards?.find((c) => c.characterId === selected) ?? cards?.[0];
  useTableRefresh(
    scenario.id,
    ["room", "scenario"],
    () => {
      if (open && !readOnly && !state.busy) void refresh();
    },
    5000,
    20000,
  );
  return (
    <>
      <button
        type="button"
        className="abyss-rules-button"
        onClick={() => {
          setOpen(true);
          void refresh();
        }}
      >
        <BookOpen size={16} />
        秘传与典籍{(state.pending || (kp && !readOnly && npcSession.pending)) && " · 待核对"}
      </button>
      {open && (
        <CocModal title="秘传与典籍" close={() => setOpen(false)} wide>
          <div className="coc-mythos">
            <p>
              {readOnly ? "结团快照 · 只读" : "本桌进度单独记录。可由 KP 直接裁定，不必先申请。"}
            </p>
            <MythosFeedback state={state} />
            {cards && !cards.length && (
              <p>{readOnly ? "这份快照没有秘传记录。" : "暂无可查看的调查员。"}</p>
            )}
            {sheet && (
              <fieldset disabled={locked}>
                {kp && (
                  <label>
                    选择调查员
                    <select value={sheet.characterId} onChange={(e) => select(e.target.value)}>
                      {cards?.map((c) => (
                        <option value={c.characterId} key={c.characterId}>
                          {c.name} · {c.progress.filter((p) => p.requested).length} 项申请
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <Investigation
                  key={`${sheet.characterId}:${state.saved}`}
                  sheet={sheet}
                  state={state}
                  kp={kp}
                  readOnly={readOnly}
                />
              </fieldset>
            )}
            {kp && !readOnly && cards && (
              <MythosNpcCast scenarioId={scenario.id} session={npcSession} />
            )}
          </div>
        </CocModal>
      )}
    </>
  );
}
