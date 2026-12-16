import type { ReactNode } from "react";
import { Flag, MapPin } from "lucide-react";
import { isFaction, type Channel, type ChannelKey, type ChannelView } from "./channels";
import type { Channels } from "./useChannels";
import "./scene-chat.css";

/** The tabs over the chat: everything, the whole table, and each scene and faction one may read. */
export function ChannelTabs({ channels: c }: { channels: Channels }) {
  if (!c.visible) return null;
  const tab = (view: ChannelView, label: ReactNode, title?: string) => (
    <button
      key={view}
      type="button"
      role="tab"
      aria-selected={c.view === view}
      className="sc-tab"
      title={title}
      onClick={() => c.setView(view)}
    >
      {label}
      {view !== "all" && c.unread.has(view) && (
        <i className="sc-unread" role="img" aria-label="有新消息" />
      )}
    </button>
  );
  return (
    <div className="sc-tabs" role="tablist" aria-label="聊天频道">
      {tab("all", "全部")}
      {tab("table", "全桌", "本桌所有人都能看到的频道")}
      {c.tabs.map(({ key, name }) =>
        isFaction(key)
          ? tab(
              key,
              <>
                <Flag size={12} aria-hidden />
                阵营 · {name}
              </>,
              `阵营「${name}」的频道，不受场景限制`,
            )
          : tab(
              key,
              <>
                <MapPin size={12} aria-hidden />
                {name}
              </>,
              `场景「${name}」的频道`,
            ),
      )}
    </div>
  );
}

const optionName = ({ key, name, players }: Channel) =>
  `${isFaction(key) ? "阵营 · " : ""}${name}${players ? `（${players.length} 名玩家）` : ""}`;

/**
 * Where the next message or roll goes. Shown wherever one can be sent. `places`: for something
 * that happens somewhere, in a scene or before the whole table, never only to a faction.
 */
export function ChannelTarget({
  channels: c,
  places = false,
}: {
  channels: Channels;
  places?: boolean;
}) {
  if (!c.choosing) return null;
  const target = places && c.target && isFaction(c.target) ? null : c.target;
  return (
    <label className={`sc-target ${target === null ? "is-missing" : ""}`}>
      {places ? "发生在" : "发到"}
      <select
        aria-label={places ? "发生在哪里" : "发到哪个频道"}
        value={target ?? ""}
        onChange={(e) => c.setTarget(e.target.value as ChannelKey)}
      >
        {target === null && (
          <option value="" disabled>
            {places ? "请选择场景" : "请选择频道"}
          </option>
        )}
        <option value="table">全桌</option>
        {(places ? c.open.filter((one) => !isFaction(one.key)) : c.open).map((channel) => (
          <option key={channel.key} value={channel.key}>
            {optionName(channel)}
          </option>
        ))}
      </select>
    </label>
  );
}

/** The same over a character sheet, whose actions post what they rolled. */
export function SheetTarget({ channels }: { channels: Channels }) {
  if (!channels.choosing) return null;
  return (
    <div className="sc-target-bar">
      <ChannelTarget channels={channels} />
      <small>从角色卡掷骰和执行动作时，记录会发到这个频道。</small>
    </div>
  );
}

/** Says in a dialog where its roll will go. */
export function ChannelNote({ channels: c }: { channels: Channels }) {
  if (!c.choosing) return null;
  const channel = c.open.find((one) => one.key === c.target);
  return (
    <p className="sc-note">
      结果发到：
      {c.target === null
        ? "尚未选择频道，请先关闭窗口并在「发到」里选择"
        : channel
          ? `${isFaction(channel.key) ? "阵营" : "场景"}「${channel.name}」`
          : "全桌"}
    </p>
  );
}
