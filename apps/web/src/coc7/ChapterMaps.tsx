import * as React from "react";
import { api, ApiError, isCurrentSession } from "../api";

type Named = { id: string; name: string };
type Choice = {
  resourceId: string | null;
  name: string;
  mode: "new" | "restore" | "active";
  paused: number;
  slots: Named[];
};
type Preview = {
  progress: number;
  version: number;
  revision: number;
  active: string;
  running: number;
  choices: Choice[];
  cards: Named[];
};
type Switch = Pick<Preview, "progress" | "version" | "revision"> & {
  resourceId: string | null;
  bindings: { slotId: string; cardId: string }[];
  confirm: true;
};
type Props = { tableId: string; session: number; progress: number; changed?: () => void };
type State = { busy: string } | { error: string } | { preview: Preview; switched: boolean };

function count(value: number) {
  return Number.isSafeInteger(value) && value >= 0;
}

function roster(rows: Named[]) {
  return (
    Array.isArray(rows) &&
    rows.every((row) => typeof row?.id === "string" && row.id && typeof row.name === "string") &&
    new Set(rows.map((row) => row.id)).size === rows.length
  );
}

function valid(view: Preview) {
  return (
    count(view.version) &&
    count(view.revision) &&
    count(view.running) &&
    typeof view.active === "string" &&
    roster(view.cards) &&
    Array.isArray(view.choices) &&
    view.choices.every(
      (choice) =>
        (choice.resourceId === null ||
          (typeof choice.resourceId === "string" && choice.resourceId)) &&
        typeof choice.name === "string" &&
        ["active", "new", "restore"].includes(choice.mode) &&
        count(choice.paused) &&
        roster(choice.slots),
    ) &&
    new Set(view.choices.map((choice) => choice.resourceId)).size === view.choices.length
  );
}

// HostHandbook unmounts this action on chapter preview or progress change. Its poll never loads maps.
export function ChapterMaps({ tableId, session, progress, changed }: Props) {
  const panel = React.useRef<HTMLElement>(null);
  const [state, setState] = React.useState<State>();
  const request = React.useRef<AbortController | undefined>(undefined);
  const livePreview = React.useRef<Preview | undefined>(undefined);
  React.useEffect(
    () => () => {
      livePreview.current = undefined;
      request.current?.abort();
    },
    [],
  );

  async function load(target?: Switch) {
    if (
      request.current ||
      (panel.current?.ownerDocument ?? document).hidden ||
      !isCurrentSession(session)
    )
      return;
    if (target && (!state || !("preview" in state) || state.preview !== livePreview.current))
      return;
    livePreview.current = undefined;
    request.current = new AbortController();
    const { signal } = request.current;
    // Discard the entire selection before dispatch; failures can only be retried as a fresh GET.
    setState({ busy: target ? "正在切换地图…" : "正在读取地图…" });
    try {
      const preview = await api<Preview>(`/tables/${encodeURIComponent(tableId)}/chapter-maps`, {
        signal,
        cache: "no-store",
        ...(target && { method: "POST", body: JSON.stringify(target) }),
      });
      if (signal.aborted || !isCurrentSession(session)) return;
      if (!valid(preview)) throw Error();
      if (preview.progress !== progress) {
        setState({ error: "章节进度已变化。请核对主持手册的当前章，再重新读取地图。" });
        return;
      }
      livePreview.current = preview;
      setState({ preview, switched: !!target });
      if (target) changed?.();
    } catch (error) {
      if (signal.aborted || !isCurrentSession(session)) return;
      const message = error instanceof ApiError && error.message.trim();
      setState({
        error: target
          ? `${message || "未能确认切图结果。"} 未自动重试，请重新读取地图并核对后再操作。`
          : message || "暂时无法读取地图，请稍后重新读取。",
      });
    } finally {
      request.current = undefined;
    }
  }

  return (
    <section ref={panel} className="abyss-handbook-action" aria-label="章节地图">
      <button
        type="button"
        aria-expanded={!!state}
        disabled={!!state && "busy" in state}
        onClick={() => {
          if (!state) return void load();
          livePreview.current = undefined;
          setState(undefined);
        }}
      >
        {state ? "收起章节地图" : "章节地图 · 预览切图"}
      </button>
      {state &&
        ("busy" in state ? (
          <small role="status">{state.busy}</small>
        ) : (
          <>
            {"error" in state ? (
              <small role="alert">{state.error}</small>
            ) : (
              <MapPreview {...state} confirm={(target) => void load(target)} />
            )}
            <button type="button" onClick={() => void load()}>
              重新读取地图
            </button>
          </>
        ))}
    </section>
  );
}

const modes = { active: "使用中", new: "首次部署", restore: "恢复存档" };

function MapPreview({
  preview,
  switched,
  confirm,
}: {
  preview: Preview;
  switched: boolean;
  confirm: (target: Switch) => void;
}) {
  const { active, choices, running, cards, progress, version, revision } = preview;
  const [selection, select] = React.useState<Choice>();
  const choice = selection && choices.includes(selection) ? selection : undefined;
  const [picks, setPicks] = React.useState(new Map<string, string>());
  function choose(next?: Choice) {
    select(next);
    setPicks(new Map());
  }
  const bindings =
    choice?.slots.map(({ id: slotId }) => ({ slotId, cardId: picks.get(slotId) ?? "" })) ?? [];
  const available = new Set(cards.map((card) => card.id));
  const ready = bindings.every(({ cardId }) => available.delete(cardId));
  return (
    <>
      <strong role="status">
        {switched ? "已切换至" : "当前地图"}：{active}
      </strong>
      <small>进行中演出：{running} 场。切图会保存当前地图，暂停未完演出。切章不会自动切图。</small>
      {choices.length > 0 && (
        <label>
          目标地图
          <select
            value={choice ? choices.indexOf(choice) : ""}
            onChange={(event) =>
              choose(event.target.value ? choices[Number(event.target.value)] : undefined)
            }
          >
            <option value="">选择地图以预览</option>
            {choices.map((item, index) => (
              <option key={index} value={index} disabled={item.mode === "active"}>
                {item.resourceId === null ? "原桌手绘图 · " : `${index + 1} · `}
                {item.name}（{modes[item.mode]}）
              </option>
            ))}
          </select>
        </label>
      )}
      {!choices.some((item) => item.mode !== "active") && <small>本章暂无其他可切换地图。</small>}
      {choice && choice.mode !== "active" && (
        <>
          <div className="abyss-handbook-copy">
            {choice.mode === "new" ? "将从本章模板新建" : "将恢复"}「{choice.name}」。
            {choice.paused > 0
              ? `有 ${choice.paused} 场演出已暂停，需守密人手动续播。`
              : "没有暂停的演出。"}
          </div>
          {choice.slots.length > 0 && (
            <strong>
              {choice.mode === "new" ? "绑定角色位" : "修复失效绑定"} · 每张卡只能选一次
            </strong>
          )}
          {choice.slots.map((slot, i) => (
            <label key={slot.id}>
              {i + 1} · {slot.name}
              <select
                value={picks.get(slot.id) ?? ""}
                onChange={(event) => setPicks(new Map(picks).set(slot.id, event.target.value))}
              >
                <option value="">选择本桌角色卡</option>
                {cards.map((card, j) => (
                  <option
                    key={card.id}
                    value={card.id}
                    disabled={bindings.some((b) => b.slotId !== slot.id && b.cardId === card.id)}
                  >
                    {j + 1} · {card.name}
                  </option>
                ))}
              </select>
            </label>
          ))}
          {choice.slots.length > cards.length && (
            <small role="alert">可用角色卡不足，无法完成绑定。</small>
          )}
          <small className="abyss-handbook-warning">如有进行中的战斗，请先结束战斗再切图。</small>
          <div className="abyss-handbook-row">
            <button
              type="button"
              className="abyss-primary"
              disabled={!ready}
              onClick={() =>
                ready &&
                confirm({
                  progress,
                  version,
                  revision,
                  resourceId: choice.resourceId,
                  bindings,
                  confirm: true,
                })
              }
            >
              确认切图
            </button>
            <button type="button" onClick={() => choose()}>
              取消
            </button>
          </div>
        </>
      )}
    </>
  );
}
