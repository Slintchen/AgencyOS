import type { SceneChannels as Channels } from "./useSceneChannels";
import "./scene-chat.css";

/** The tabs over the chat: everything, the whole table, and each scene one may read. */
export function SceneTabs({ channels: c }: { channels: Channels }) {
  if (!c.visible) return null;
  const tab = (id: string, label: string, title?: string) => (
    <button
      key={id}
      type="button"
      role="tab"
      aria-selected={c.view === id}
      className="sc-tab"
      title={title}
      onClick={() => c.setView(id)}
    >
      {label}
      {c.unread.has(id) && <i className="sc-unread" role="img" aria-label="有新消息" />}
    </button>
  );
  return (
    <div className="sc-tabs" role="tablist" aria-label="聊天频道">
      {tab("all", "全部")}
      {tab("table", "全桌", "本桌所有人都能看到的频道")}
      {c.tabs.map((s) => tab(s.id, s.name, `场景「${s.name}」的频道`))}
    </div>
  );
}

/** Where the next message or roll goes. Shown wherever one can be sent. */
export function SceneTarget({ channels: c }: { channels: Channels }) {
  if (!c.choosing) return null;
  const scenes = c.channels.sceneChat ? c.channels.scenes : [];
  return (
    <label className={`sc-target ${c.target === null ? "is-missing" : ""}`}>
      发到
      <select
        aria-label="发到哪个频道"
        value={c.target ?? ""}
        onChange={(e) => c.setTarget(e.target.value)}
      >
        {c.target === null && (
          <option value="" disabled>
            请选择频道
          </option>
        )}
        <option value="table">全桌</option>
        {scenes.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
            {s.players ? `（${s.players.length} 名玩家）` : ""}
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
      <SceneTarget channels={channels} />
      <small>从角色卡掷骰和执行动作时，记录会发到这个频道。</small>
    </div>
  );
}

/** Says in a dialog where its roll will go. */
export function SceneNote({ channels: c }: { channels: Channels }) {
  if (!c.choosing) return null;
  const scene = c.channels.scenes.find((s) => s.id === c.target);
  return (
    <p className="sc-note">
      结果发到：
      {c.target === null
        ? "尚未选择频道，请先关闭窗口并在「发到」里选择"
        : scene
          ? `场景「${scene.name}」`
          : "全桌"}
    </p>
  );
}
