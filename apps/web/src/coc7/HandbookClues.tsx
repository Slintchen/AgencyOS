import * as React from "react";
import { isCurrentSession } from "../api";
import {
  canPin,
  cardProblem,
  deliveryFields,
  emptyResources,
  pinClue,
  watchResources,
  type Clue,
  type Reader,
  type ResourceState,
} from "./handbookClueModel";
import type { HandbookActionsProps } from "./handbookView";
import { useHandbookWrite } from "./handbookWrites";
import { useTableRefresh } from "./tableEvents";

type Options = { actions?: HandbookActionsProps; board?: boolean };
type Props = Reader & Options & { children: React.ReactNode };
const Resources = React.createContext<ResourceState & Options & { refresh: () => void }>({
  ...emptyResources,
  refresh: () => {},
});

export const useHandbookResources = () => React.useContext(Resources);

// NPC bindings, receipts and board controls share one request for this open reader.
export function HandbookResources(props: Props) {
  const { tableId, session, keeper, active } = props;
  if (!isCurrentSession(session)) return null;
  return <ResourceFeed key={`${session}:${tableId}:${keeper}:${active}`} {...props} />;
}

function ResourceFeed({ tableId, session, keeper, active, actions, board, children }: Props) {
  const [state, setState] = React.useState(emptyResources);
  const watch = React.useRef<ReturnType<typeof watchResources> | null>(null);
  React.useEffect(() => {
    watch.current = watchResources({ tableId, session, keeper, active }, setState);
    return () => {
      watch.current?.close();
      watch.current = null;
    };
  }, [tableId, session, keeper, active]);
  const refresh = React.useCallback(() => watch.current?.refresh(), []);
  useTableRefresh(
    tableId,
    ["room", "npcs"],
    refresh,
    active ? 5000 : 60000,
    active ? 30000 : 60000,
  );
  if (!isCurrentSession(session)) return null;
  const current = keeper && active && actions?.tableId === tableId && actions.session === session;
  return (
    <Resources.Provider
      value={{ ...state, refresh, board, actions: current ? actions : undefined }}
    >
      {children}
    </Resources.Provider>
  );
}

type Seats = HandbookActionsProps["participants"];

function playerName(seats: Seats, id: string) {
  const name = seats.find((seat) => seat.userId === id)?.displayName;
  if (!name) return `原收件人（${id}）`;
  return seats.some((seat) => seat.userId !== id && seat.displayName === name)
    ? `${name}（${id}）`
    : name;
}

function ClueText({ name, detail }: Pick<Clue, "name" | "detail">) {
  return (
    <div className="abyss-clue-text">
      <strong>{name}</strong>
      <p>{detail || "（无说明）"}</p>
    </div>
  );
}

export function HandbookDelivery(props: HandbookActionsProps) {
  const { participants, resources } = props;
  const choices = resources.filter((item) => item.kind === "线索");
  const { npcs, refresh } = useHandbookResources();
  const group = React.useId();
  const [resourceId, select] = React.useState("");
  const [audience, setAudience] = React.useState<Clue["audience"]>("private");
  const [ids, choose] = React.useState<string[]>([]);
  const [preview, setPreview] = React.useState("");
  const [notice, setNotice] = React.useState("");

  function reset(message = "") {
    select("");
    setAudience("private");
    choose([]);
    setPreview("");
    setNotice(message);
  }

  const write = useHandbookWrite<{ clueId: string }>(
    props,
    "clues",
    () => {
      reset("线索已发放，可在「已获线索」中核对。");
      refresh();
    },
    () => {
      reset();
      refresh();
    },
  );
  if (!choices.length || !isCurrentSession(props.session)) return null;

  const selected = choices.find((item) => item.id === resourceId);
  const fields = deliveryFields(props, resourceId, audience, ids);
  const recipients = audience === "table" ? participants.map((seat) => seat.userId) : ids;
  const names = recipients.map((id) => playerName(participants, id)).join("、");
  // A changed roster invalidates the preview; never silently shrink the intended audience.
  const stamp =
    fields &&
    selected &&
    JSON.stringify([fields, recipients, names, selected.name, selected.detail]);
  const reviewing = !!stamp && stamp === preview;
  const locked = write.busy || write.pending || !npcs;
  function edit() {
    write.discard();
    setPreview("");
    setNotice("");
  }
  return (
    <section className="abyss-clue-delivery" aria-label="发放线索">
      <h4>发放线索</h4>
      <fieldset disabled={locked || reviewing}>
        <label>
          本章线索
          <select
            value={resourceId}
            aria-label="本章线索"
            onChange={(event) => {
              edit();
              select(event.target.value);
            }}
          >
            <option value="">选择要交给玩家的线索</option>
            {choices.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
        </label>
        <div className="abyss-clue-options">
          {(["private", "table"] as const).map((value) => (
            <label key={value}>
              <input
                type="radio"
                name={group}
                value={value}
                checked={value === audience}
                onChange={() => {
                  edit();
                  setAudience(value);
                  choose([]);
                }}
              />
              {value === "table" ? "全桌" : "指定玩家"}
            </label>
          ))}
        </div>
        {audience === "private" && (
          <>
            <small>仅交给勾选的玩家。全选仍为私密，不发私聊，不能上板。</small>
            <div className="abyss-clue-seats">
              {participants.map(({ userId }) => (
                <label key={userId}>
                  <input
                    type="checkbox"
                    checked={ids.includes(userId)}
                    onChange={(event) => {
                      edit();
                      choose(
                        event.target.checked ? [...ids, userId] : ids.filter((id) => id !== userId),
                      );
                    }}
                  />
                  {playerName(participants, userId)}
                </label>
              ))}
            </div>
            {ids.length > 0 && !fields && selected && (
              <div className="abyss-clue-options">
                <small>请重新选择 1 至 30 名在席玩家。</small>
                <button
                  type="button"
                  onClick={() => {
                    edit();
                    choose([]);
                  }}
                >
                  清空选择
                </button>
              </div>
            )}
          </>
        )}
      </fieldset>
      {!participants.length && <small>当前没有在席玩家。</small>}
      {reviewing && selected && fields && (
        <div className="abyss-clue-preview">
          <ClueText {...selected} />
          <strong>
            {audience === "table" ? "全桌 · 当前在席玩家" : "私密 · 仅指定玩家"}：{names}
          </strong>
          <p>已看过的信息无法收回。发放不会自动添加到线索板。</p>
        </div>
      )}
      <div className="abyss-clue-options">
        {write.pending ? (
          <>
            <button type="button" disabled={!npcs} onClick={() => void write.retry()}>
              按原请求重试
            </button>
            <button
              type="button"
              onClick={() => {
                write.discard();
                reset();
                refresh();
              }}
            >
              已核对，清除待确认项
            </button>
          </>
        ) : reviewing && fields ? (
          <>
            <button
              type="button"
              className="abyss-primary"
              disabled={locked || !participants.length}
              onClick={() => void write.submit(fields)}
            >
              确认发放
            </button>
            <button type="button" disabled={write.busy} onClick={edit}>
              取消
            </button>
          </>
        ) : (
          <button
            type="button"
            disabled={locked || !stamp || !participants.length}
            onClick={() => stamp && setPreview(stamp)}
          >
            预览发放
          </button>
        )}
      </div>
      {write.busy && <p role="status">正在发放…</p>}
      {write.error && <p role="alert">{write.error}</p>}
      {notice && <p role="status">{notice}</p>}
    </section>
  );
}

function BoardPreview({ clue, actions }: { clue: Clue; actions: HandbookActionsProps }) {
  const [open, setOpen] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [result, setResult] = React.useState<Awaited<ReturnType<typeof pinClue>>>();
  const pending = React.useRef<AbortController | null>(null);
  React.useLayoutEffect(() => () => pending.current?.abort(), []);
  const { refresh } = useHandbookResources();
  const problem = cardProblem(clue);
  if (problem) return <p className="abyss-muted">{problem}</p>;

  async function confirm() {
    if (pending.current || !open) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    const outcome = await pinClue(actions, clue, controller.signal);
    if (controller.signal.aborted || !isCurrentSession(actions.session)) return;
    pending.current = null;
    setOpen(false);
    setBusy(false);
    setResult(outcome);
    if (outcome.stale) {
      actions.refresh();
      refresh();
    }
  }

  return (
    <>
      {open ? (
        <div className="abyss-clue-board-preview">
          <ClueText {...clue} />
          <p>共享线索板上的卡片可编辑，旁观者也能看到。已看过的信息无法收回。</p>
          <div className="abyss-clue-options">
            <button
              type="button"
              className="abyss-primary"
              disabled={busy}
              onClick={() => void confirm()}
            >
              确认上板
            </button>
            <button type="button" disabled={busy} onClick={() => setOpen(false)}>
              取消
            </button>
          </div>
        </div>
      ) : (
        !result?.done && (
          <button
            type="button"
            onClick={() => {
              setResult(undefined);
              setOpen(true);
            }}
          >
            预览上板
          </button>
        )
      )}
      {result && <p role="status">{result.message}</p>}
    </>
  );
}

export function HandbookClues({ tableId, session, keeper, active }: Reader) {
  const { clues, actions, board, error, refresh } = useHandbookResources();
  if (!isCurrentSession(session)) return null;
  if (error)
    return (
      <div role="alert" className="abyss-clue-inbox">
        <p>{error}</p>
        <button type="button" onClick={refresh}>
          重读本桌资料
        </button>
      </div>
    );
  if (!clues.length) return null;
  const current =
    keeper && active && board && actions?.tableId === tableId && actions.session === session;
  return (
    <section className="abyss-clue-inbox" aria-label="已获线索">
      <h4>已获线索</h4>
      <div className="abyss-clue-list">
        {[...clues].reverse().map((clue) => (
          <article key={clue.id}>
            <small>
              {clue.audience === "table" ? "全桌" : "私密"}
              {keeper &&
                actions &&
                clue.recipientIds &&
                ` · ${clue.recipientIds.map((id) => playerName(actions.participants, id)).join("、")}`}
              {" · "}
              <time dateTime={clue.createdAt}>{new Date(clue.createdAt).toLocaleString()}</time>
            </small>
            <ClueText {...clue} />
            {current && canPin(clue, actions.resources) && (
              <BoardPreview
                key={`${actions.chapterId}:${actions.version}`}
                clue={clue}
                actions={actions}
              />
            )}
          </article>
        ))}
      </div>
    </section>
  );
}
