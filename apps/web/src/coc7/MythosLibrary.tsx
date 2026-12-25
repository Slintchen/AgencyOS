import { useState, useSyncExternalStore } from "react";
import { onSessionChange, sessionGeneration } from "../api";
import { EntryEditor, EntrySummary } from "./MythosEntries";
import { MythosFeedback, useMythosSession } from "./MythosSession";
import "./mythos.css";

type Props = { characterId: string; locked: boolean; changed: (version: number) => void };

export function MythosLibrary(props: Props) {
  const generation = useSyncExternalStore(onSessionChange, sessionGeneration, sessionGeneration);
  return <Library key={`${generation}:${props.characterId}:${props.locked}`} {...props} />;
}

function Library({ characterId, changed, locked }: Props) {
  const [open, setOpen] = useState(false);
  const state = useMythosSession(`/coc7/characters/${characterId}/mythos`, true, changed);
  const sheet = state.cards?.[0];
  return (
    <details
      className="coc-mythos mythos-library"
      onToggle={(e) => {
        setOpen(e.currentTarget.open);
        if (e.currentTarget.open) void state.refresh();
      }}
    >
      <summary>秘传与典籍{state.pending && " · 待核对"}</summary>
      {open && (
        <>
          <p>
            {locked
              ? "人物卡已锁定，这里仅供查阅。"
              : "局外自填条目待 KP 核验。已核验条目不可在此改动。"}
            本桌进度请到房间查看。
          </p>
          <MythosFeedback state={state} />
          {sheet && (
            <fieldset disabled={state.locked} key={state.saved}>
              {!locked && <EntryEditor state={state} sheet={sheet} />}
              {!sheet.entries.length && <p className="abyss-muted">还没有已知的法术或典籍。</p>}
              {sheet.entries.map((entry) => (
                <article className="mythos-entry" key={entry.id}>
                  <EntrySummary entry={entry} />
                  {!locked && <EntryEditor state={state} sheet={sheet} existing={entry} />}
                </article>
              ))}
            </fieldset>
          )}
        </>
      )}
    </details>
  );
}
