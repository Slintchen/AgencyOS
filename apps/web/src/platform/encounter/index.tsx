import { useState } from "react";
import { Battle, Setup } from "./Battle";
import { Music } from "./Music";
import { useEncounter } from "./useEncounter";
import { Loot } from "./loot";
import { DmPanel } from "./dm";
import { AdvancedPanel } from "./advanced";
import { TurnActions } from "./turn";
import type { Kind, Send } from "./model";
import "./panel.css";
import "./turn/turn.css";

type Props = {
  tableId: string;
  moduleId: string;
  host: boolean;
  edition: string;
  capabilities: readonly string[];
};

export function Encounter(props: Props) {
  const { tableId, moduleId, host, edition } = props;
  const path = `/${encodeURIComponent(moduleId)}/tables/${encodeURIComponent(tableId)}/encounter`;
  // Drop drafts, the private roster, in-flight responses and local music on permission changes.
  return <Panel key={`${path}:${host}:${edition}`} path={path} {...props} />;
}

function Panel({ path, host, edition, capabilities, tableId, moduleId }: Props & { path: string }) {
  const { snapshot, busy: writing, send, syncError, actionError, refresh } = useEncounter(path);
  const [expanded, setExpanded] = useState(false);
  const has = (suffix: string) => capabilities.includes(`${moduleId}.${suffix}`);
  const ruling = has("dm-rulings-v1");
  const roster = has("encounter-roster-v1");
  const syncing = writing || !!syncError;
  const busy = syncing || !!snapshot?.rulingPending;
  const battle = !!snapshot?.current;
  const actor = snapshot?.fighters.find((f) => f.id === snapshot.current);
  const title = !snapshot
    ? "遭遇"
    : battle
      ? `${snapshot.paused ? "已暂停 · " : ""}第 ${snapshot.round} 轮 · ${actor ? (snapshot.pendingTurn ? `预选 ${actor.name}` : `${actor.name} 的回合`) : "等待主持处理"}`
      : "自由探索";
  return (
    <section className="enc-panel" aria-label="冒险与战斗">
      <button
        className="enc-toggle"
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
      >
        <span>
          {edition} ◆ {title}
        </span>
        <span>
          {syncError && "同步异常 · "}
          {expanded ? "收起 ▴" : "冒险与战斗 ▾"}
        </span>
      </button>
      <div hidden={!expanded}>
        <div className="enc-body enc-stack">
          {syncError && (
            <div role="alert" className="enc-line">
              {syncError}
              <button type="button" className="p-btn small" disabled={writing} onClick={refresh}>
                重新同步
              </button>
            </div>
          )}
          {actionError && <p role="alert">{actionError}</p>}
          {snapshot ? (
            <>
              {battle ? (
                <>
                  {has("turn-actions-v1") && (
                    <TurnActions
                      snapshot={snapshot}
                      busy={busy || !expanded}
                      send={send}
                      monsters={host && has("monster-actions-v1")}
                    />
                  )}
                  <Battle {...{ snapshot, busy, send, edition, host }} />
                </>
              ) : (
                <>
                  {snapshot.reason && <strong>战斗结束 · {snapshot.reason}</strong>}
                  <p>
                    DM 描述场景，大家随时宣言，不用轮流。DM
                    可直接裁定；结果不确定时，请玩家在桌卡检定，再描述结果。
                  </p>
                  {host && (
                    <Setup
                      key={snapshot.board ? "board" : "grid"}
                      {...{ snapshot, busy, send, edition }}
                    />
                  )}
                </>
              )}
              {host && (ruling || roster) && (
                <DmPanel
                  {...{ snapshot, send, edition, tableId, moduleId, ruling, roster, refresh }}
                  busy={syncing}
                />
              )}
              {host && has("advanced-encounter-v1") && snapshot.advanced && (
                <AdvancedPanel {...{ snapshot, send, busy, edition, tableId, moduleId, refresh }} />
              )}
              {has("loot-v1") && expanded && !syncError && (
                <Loot
                  {...{ tableId, moduleId, host }}
                  settlement={has("loot-settlement-v1")}
                  attunement={has("attunement-v1")}
                />
              )}
              <div className="enc-journal">
                <Narration host={host} busy={busy} send={send} />
                <div className="enc-stack">
                  <strong>{host ? "主持可见记录" : "全桌记录"} · 最新在前</strong>
                  <ol className="enc-history">
                    {!snapshot.log.length && <li>还没有记录。</li>}
                    {snapshot.log
                      .slice()
                      .reverse()
                      .map((line, i) => (
                        <li key={i}>{line}</li>
                      ))}
                  </ol>
                </div>
              </div>
              <Music battle={battle} />
            </>
          ) : (
            !syncError && <p>正在同步桌况…</p>
          )}
        </div>
      </div>
    </section>
  );
}

const labels = { scene: "描述场景", intent: "行动宣言", result: "裁定结果" };
const hints = {
  scene: "描述所见所闻，问大家想做什么。",
  intent: "我想做什么？打算怎样做？",
  result: "描述裁定或检定后的变化，交还行动。",
};

function Narration({ host, busy, send }: { host: boolean; busy: boolean; send: Send }) {
  const [kind, setKind] = useState<Kind>(host ? "scene" : "intent");
  const [drafts, setDrafts] = useState({ scene: "", intent: "", result: "" });
  const draft = drafts[kind];
  async function publish() {
    const ok = await send({ op: "narrate", kind, text: draft.trim() });
    if (ok) setDrafts((latest) => (latest[kind] === draft ? { ...latest, [kind]: "" } : latest));
  }
  return (
    <div className="enc-stack">
      {host ? (
        <div className="enc-line">
          {(["scene", "intent", "result"] as const).map((value) => (
            <button
              type="button"
              className={`p-btn small ${kind === value ? "primary" : ""}`}
              key={value}
              aria-pressed={kind === value}
              onClick={() => setKind(value)}
            >
              {labels[value]}
            </button>
          ))}
        </div>
      ) : (
        <strong>行动宣言</strong>
      )}
      <textarea
        className="p-textarea"
        aria-label={labels[kind]}
        rows={3}
        maxLength={500}
        placeholder={hints[kind]}
        value={draft}
        onChange={(e) => setDrafts({ ...drafts, [kind]: e.target.value })}
      />
      <div className="enc-line">
        <button
          type="button"
          className="p-btn small primary"
          disabled={busy || !draft.trim()}
          onClick={publish}
        >
          发布到全桌
        </button>
        <small>{draft.length}/500</small>
      </div>
    </div>
  );
}
