import { useState } from "react";
import {
  invite,
  preview,
  socialAction,
  type FriendAction,
  type Person,
  type Preview,
  type SocialState,
} from "./api";
import {
  Confirm,
  CopyCode,
  InvitationCard,
  Panel,
  roomLabel,
  usePanel,
  type PanelState,
} from "./Panel";
import PreviewPanel from "./Preview";

function CodeForm({
  room,
  submit,
}: {
  room?: boolean;
  submit: (code: string, clear: () => void) => void;
}) {
  const [value, setValue] = useState("");
  const label = room ? "房间邀请码" : "好友码";
  return (
    <form
      className="soc-row"
      onSubmit={(e) => {
        e.preventDefault();
        e.stopPropagation();
        if (value.trim()) submit(value.trim(), () => setValue(""));
      }}
    >
      <label>
        {label}
        <input
          value={value}
          onChange={(e) => setValue(e.target.value)}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          maxLength={64}
          placeholder={room ? "R-XXXX-XXXX-XXXX" : "F-XXXX-XXXX"}
        />
      </label>
      <button type="submit" className="soc-primary" disabled={!value.trim()}>
        {room ? "用邀请码加入" : "发送申请"}
      </button>
    </form>
  );
}

function InviteFriend({
  person,
  state,
  panel,
}: {
  person: Person;
  state: SocialState;
  panel: PanelState;
}) {
  const [selected, setSelected] = useState("");
  const room = state.hosting.find((r) => r.id === selected);
  const sent = room && state.sent.some((i) => i.to.id === person.id && i.room.id === room.id);
  if (!state.hosting.length) return <p>你还没有正在招募的桌。</p>;
  return (
    <div className="soc-row">
      <label>
        我正在招募的桌
        <select value={room?.id || ""} onChange={(e) => setSelected(e.target.value)}>
          <option value="">请选择团桌</option>
          {state.hosting.map((item) => (
            <option key={item.id} value={item.id}>
              {roomLabel(item)}
            </option>
          ))}
        </select>
      </label>
      <button
        type="button"
        className="soc-primary"
        disabled={!room || sent}
        onClick={() =>
          room && void panel.run(() => invite(room.id, person.id), "已发送邀请，好友仍需报名。")
        }
      >
        {sent ? "已邀请" : "发送邀请"}
      </button>
    </div>
  );
}

function People({
  state,
  panel,
  group,
}: {
  state: SocialState;
  panel: PanelState;
  group: "friends" | "incoming" | "outgoing" | "blocked";
}) {
  const [target, setTarget] = useState("");
  function action(body: FriendAction, text: string) {
    void panel.run(() => socialAction(body), text);
  }
  const people = state[group];
  if (!people.length)
    return (
      <p>{group === "friends" ? "还没有好友。输入好友码，或从同桌成员中添加。" : "暂无记录。"}</p>
    );
  return people.map((person) => {
    const { id: userId, displayName } = person;
    return (
      <article key={userId} className="soc-card">
        <div className="soc-row">
          <strong>
            <bdi>{displayName}</bdi>
          </strong>
          {group === "friends" && (
            <>
              <button
                type="button"
                className="soc-primary"
                aria-expanded={target === userId}
                onClick={() => setTarget(target === userId ? "" : userId)}
              >
                邀请好友
              </button>
              <Confirm
                label="删除好友"
                detail={`删除「${displayName}」后，双方未使用的邀请会失效。不会退桌或关闭房间码。`}
                onConfirm={() => action({ action: "remove", userId }, "已删除好友。")}
              />
            </>
          )}
          {group === "incoming" && (
            <>
              <button
                type="button"
                className="soc-primary"
                onClick={() => action({ action: "accept", userId }, "已成为好友。")}
              >
                同意
              </button>
              <button
                type="button"
                onClick={() => action({ action: "ignore", userId }, "已忽略申请。")}
              >
                忽略
              </button>
            </>
          )}
          {group === "outgoing" && (
            <button
              type="button"
              onClick={() => action({ action: "withdraw", userId }, "已撤回申请。")}
            >
              撤回
            </button>
          )}
          {group === "blocked" ? (
            <button
              type="button"
              onClick={() =>
                action({ action: "unblock", userId }, "已解除屏蔽，好友关系不会自动恢复。")
              }
            >
              解除屏蔽
            </button>
          ) : (
            <Confirm
              label="屏蔽"
              detail={`屏蔽「${displayName}」会解除好友关系、取消申请和未使用的邀请，不影响席位或房间码。解除屏蔽不会恢复关系。`}
              onConfirm={() => action({ action: "block", userId }, "已屏蔽。")}
            />
          )}
        </div>
        {group === "friends" && target === userId && (
          <InviteFriend state={state} panel={panel} person={person} />
        )}
      </article>
    );
  });
}

export default function Center({ onClose }: { onClose: () => void }) {
  const panel = usePanel(onClose);
  const { state, run } = panel;
  const [tab, setTab] = useState("好友");
  const [data, setData] = useState<Preview>();
  if (data)
    return (
      <Panel
        key="preview"
        title="查看并报名"
        panel={panel}
        onClose={onClose}
        onBack={() => setData(undefined)}
      >
        <PreviewPanel data={data} onClose={onClose} />
      </Panel>
    );
  return (
    <Panel title="好友与邀请" panel={panel} onClose={onClose}>
      {state && (
        <>
          <div className="soc-tabs" role="group" aria-label="好友与邀请分类">
            {["好友", "好友申请", "房间邀请"].map((label, index) => {
              const count = [0, state.incoming.length, state.received.length][index];
              return (
                <button
                  type="button"
                  key={label}
                  aria-pressed={tab === label}
                  onClick={() => {
                    setTab(label);
                    panel.setMessage(undefined);
                  }}
                >
                  {label}
                  {count > 0 && <span>{count}</span>}
                </button>
              );
            })}
          </div>
          <div key={tab} className="soc-list">
            {tab === "好友" && (
              <>
                <div className="soc-card soc-code">
                  <div className="soc-row">
                    <strong>我的好友码</strong>
                    <Confirm
                      label="更换好友码"
                      detail="旧码将立即失效，不影响已有好友。"
                      onConfirm={() =>
                        void run(() => socialAction({ action: "rotate" }), "已更换好友码。")
                      }
                    />
                  </div>
                  <CopyCode key={state.code} code={state.code} />
                </div>
                <CodeForm
                  submit={(code, clear) =>
                    void run(
                      () => socialAction({ action: "request", code }),
                      "已发送申请，请等待对方同意。",
                      clear,
                    )
                  }
                />
                <h3>我的好友 · {state.friends.length}</h3>
                <People state={state} panel={panel} group="friends" />
              </>
            )}
            {tab === "好友申请" && (
              <>
                <label className="soc-check">
                  <input
                    type="checkbox"
                    checked={state.accepting}
                    onChange={(e) => {
                      const accepting = e.target.checked;
                      void run(
                        () => socialAction({ action: "settings", accepting }),
                        accepting ? "已开启新申请。" : "已关闭新申请。",
                      );
                    }}
                  />
                  接收新的好友申请
                </label>
                <h3>收到的申请</h3>
                <People group="incoming" state={state} panel={panel} />
                <h3>发出的申请</h3>
                <People group="outgoing" state={state} panel={panel} />
                <h3>已屏蔽</h3>
                <People group="blocked" state={state} panel={panel} />
              </>
            )}
            {tab === "房间邀请" && (
              <>
                <CodeForm room submit={(code) => void run(() => preview({ code }), "", setData)} />
                <p>先查看团桌，再按规则报名。不会自动入座或添加好友。</p>
                <h3>收到的邀请</h3>
                {!state.received.length && <p>暂无待处理的邀请。</p>}
                {state.received.map((item) => (
                  <InvitationCard
                    key={item.id}
                    item={item}
                    panel={panel}
                    view={() => void run(() => preview({ invitationId: item.id }), "", setData)}
                  />
                ))}
                <h3>发出的邀请</h3>
                {!state.sent.length && <p>暂无已发出的邀请。</p>}
                {state.sent.map((item) => (
                  <InvitationCard key={item.id} item={item} panel={panel} />
                ))}
              </>
            )}
          </div>
        </>
      )}
    </Panel>
  );
}
