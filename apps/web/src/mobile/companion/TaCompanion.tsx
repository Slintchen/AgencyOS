import { useState, type ComponentProps, type ReactNode } from "react";
import { dateTime, missionStates, missionTypes, type Mission } from "../../api";
import { RollDialog } from "../../RollDialog";
import { qualityNames, RollResult } from "../../RollResult";
import { useTerminology } from "../../Terminology";
import { useResource } from "../../useResource";
import DiceScreen from "./DiceScreen";
import type Companion from "./Companion";
import "./taScreen.css";

type Room = {
  mission: Mission;
  participants: { id: string; displayName: string }[];
  rollCount: number;
  qaRemaining?: Record<string, number> | null;
  unlimitedQa?: boolean;
};
type Message = {
  id: string;
  roomId: string;
  kind: string;
  senderName: string;
  createdAt: string;
  roll?: ComponentProps<typeof RollResult>["roll"];
};
type Props = {
  me: string;
  role: "host" | "player" | "observer";
  room: Room;
  messages: Message[];
  connected: boolean;
  onRolled: (message: Message) => void;
  more: ReactNode;
};

export function taScreens(props: Props): ComponentProps<typeof Companion>["screens"] {
  const { me, room, connected, role } = props;
  const { mission, participants, rollCount } = room;
  const brief = (
    <section className="ta40-panel" aria-label="任务简报">
      <small>
        {mission.code} · {missionTypes[mission.type] ?? "外勤行动"} ·{" "}
        {dateTime(mission.scheduledAt)}
      </small>
      <h3>{mission.name}</h3>
      <strong>
        {missionStates[mission.status] ?? "外勤行动"} · {rollCount} 次掷骰 ·{" "}
        {connected ? "已连接" : "正在重连"}
      </strong>
      {mission.summary && <p>{mission.summary}</p>}
      <details>
        <summary>外勤小组 · {participants.length} 人</summary>
        <ul>
          {participants.map((p) => (
            <li key={p.id}>{p.displayName}</li>
          ))}
        </ul>
      </details>
    </section>
  );
  const readOnly = role === "observer" || mission.status !== "active";
  const screens: ComponentProps<typeof Companion>["screens"] = {
    dice: (locked) => {
      const disabled = locked || readOnly || !connected;
      // A relock, disconnect or seat change must discard any open form, even on unlock.
      return (
        <TaDice
          key={disabled ? "readonly" : role}
          roomId={mission.id}
          gm={role === "host"}
          disabled={disabled}
          hint={
            readOnly ? "当前仅可查看掷骰记录。" : !connected ? "正在重新连接外勤通讯…" : undefined
          }
          messages={props.messages}
          onRolled={props.onRolled}
          more={
            <>
              {props.more}
              {role === "observer" && brief}
            </>
          }
        />
      );
    },
  };
  if (role === "player") {
    screens.sheet = () => (
      <div className="ta40-view">
        <Agent me={me} qa={room.qaRemaining} unlimited={room.unlimitedQa} />
        {brief}
      </div>
    );
  }
  // A platform observer can receive private fields from the API, but is not the host.
  if (role === "host") {
    screens.keeper = () => (
      <div className="ta40-view">
        <section className="ta40-panel" aria-label="主持专用">
          <h3>混沌池 · {mission.chaos ?? "—"}</h3>
          {mission.gmNotes && <p>{mission.gmNotes}</p>}
        </section>
        {brief}
      </div>
    );
  }
  return screens;
}

type Card = {
  ownerId: string;
  name: string;
  codename?: string;
  qualities: Record<string, { current: number; max: number }>;
  abilities?: {
    id: string;
    name: string;
    quality: string;
    trigger?: string;
    onSuccess?: string;
    onFailure?: string;
  }[];
};

function Agent({
  me,
  qa,
  unlimited,
}: {
  me: string;
  qa: Room["qaRemaining"];
  unlimited?: boolean;
}) {
  const { data, loading, error, reload } = useResource<Card>("/ta/characters/me");
  const { label } = useTerminology();
  if (loading) return <p role="status">正在读取特工档案…</p>;
  if (error || data?.ownerId !== me)
    return (
      <p role="alert">
        无法读取本人档案。
        <button type="button" onClick={reload}>
          重试
        </button>
      </p>
    );
  return (
    <section className="ta40-panel" aria-label="我的特工档案">
      <h3>{[data.codename, data.name].filter(Boolean).join(" · ") || "我的特工档案"}</h3>
      <strong>{unlimited ? "演示 QA · 不限次数" : "可用 QA / 上限"}</strong>
      {!unlimited && (
        <dl>
          {Object.entries(qualityNames).map(([id, name]) => (
            <div key={id}>
              <dt>{name}</dt>
              <dd>
                {qa?.[id] ?? data.qualities[id]?.current ?? "—"} / {data.qualities[id]?.max ?? "—"}
              </dd>
            </div>
          ))}
        </dl>
      )}
      {!data.abilities?.length && <p>角色卡还没有异常能力。</p>}
      {data.abilities?.map((ability, index) => (
        <details key={`${ability.id}:${index}`}>
          <summary>
            {ability.name ? label(ability.name, "ability.") : "未命名能力"} ·{" "}
            {qualityNames[ability.quality] ?? "待填写素质"}
          </summary>
          <p>触发 / 代价：{ability.trigger || "未填写"}</p>
          {ability.onSuccess && <p>成功：{ability.onSuccess}</p>}
          {ability.onFailure && <p>失败：{ability.onFailure}</p>}
        </details>
      ))}
    </section>
  );
}

function TaDice({
  roomId,
  gm,
  disabled,
  hint,
  messages,
  more,
  onRolled,
}: Pick<Props, "messages" | "more" | "onRolled"> & {
  roomId: string;
  gm: boolean;
  disabled: boolean;
  hint?: string;
}) {
  const [open, setOpen] = useState(false);
  const results = messages
    .filter((m) => m.roomId === roomId && m.kind === "roll" && m.roll)
    .reverse();
  return (
    <>
      <DiceScreen
        locked={disabled}
        hint={hint}
        results={results.map((m) => (
          <article className="ta40-roll" key={m.id}>
            <small>
              {m.senderName} · {dateTime(m.createdAt)}
            </small>
            <RollResult roll={m.roll!} />
          </article>
        ))}
        more={more}
      >
        <button type="button" disabled={disabled} onClick={() => setOpen(true)}>
          发起掷骰 · 6d4
        </button>
      </DiceScreen>
      {!disabled && open && (
        <div className="ta40-dialog">
          <RollDialog
            roomId={roomId}
            gm={gm}
            mobile
            onRolled={onRolled}
            onClose={() => setOpen(false)}
          />
        </div>
      )}
    </>
  );
}
