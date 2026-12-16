import { useState } from "react";
import { Dialog } from "./MapDialogs";
import { type Options, type View, type Send } from "./live";
export function Settings({
  name,
  investigation,
  view,
  live,
  send,
  close,
}: {
  name: string;
  investigation: boolean;
  view: View;
  live: boolean;
  send: Send;
  close: () => void;
}) {
  const [s, update] = useState(view.settings);
  const [failed, setFailed] = useState(false);
  const set = (v: Partial<Options>) => update({ ...s, ...v });
  const bool = (
    key: "enabled" | "free" | "downMove" | "remember" | "fog" | "sceneChat",
    label: string,
  ) => (
    <label className="tw-check">
      <input
        type="checkbox"
        checked={!!s[key]}
        onChange={(e) => set({ [key]: e.target.checked })}
      />
      {label}
    </label>
  );
  return (
    <Dialog title={`${name}设置`} close={close}>
      <fieldset disabled={live}>{bool("enabled", `本桌启用${name}`)}</fieldset>
      <label>
        行动方式
        <select value={s.turn} onChange={(e) => set({ turn: e.target.value as Options["turn"] })}>
          <option value="free">自由行动 · 随时移动</option>
          {(view.policy.turns ?? ["shared"]).map((k) => (
            <option key={k} value={k}>
              {k === "shared" ? "统一回合 · 全员同时行动" : "行动顺序 · 逐个棋子行动"}
            </option>
          ))}
        </select>
      </label>
      {view.supports?.sceneChat && (
        <fieldset>
          {bool("sceneChat", "场景独立聊天 · 每个场景一个频道，全桌频道保留")}
          <p>
            玩家只能读到自己棋子所在场景的消息，而且只有自己在场时说过的；主持人可以查看所有场景。
            开团后也可以随时开关，关闭后已有的场景消息仍只对原来的读者可见。
          </p>
          <p>
            玩家的棋子分属两个以上阵营时，每个阵营还会有自己的频道，不受场景限制；只有一个阵营有玩家时不显示。
            频道出现后，玩家会看到自己阵营的名称，也会知道另有玩家属于其他阵营。
          </p>
        </fieldset>
      )}
      <fieldset disabled={live}>
        {bool("free", "自由移动 · 不吸附网格，不检查占位")}
        <label>
          默认每回合移动格数
          <input
            type="number"
            min={0}
            max={512}
            value={s.move}
            onChange={(e) => set({ move: +e.target.value })}
          />
        </label>
        {bool("fog", "战争迷雾 · 墙壁遮挡视野")}
        {s.fog && (
          <>
            <div className="tw-pair">
              <label>
                视野共享
                <select
                  value={s.share}
                  onChange={(e) => set({ share: e.target.value as Options["share"] })}
                >
                  <option value="team">全队共享</option>
                  <option value="individual">独立视野</option>
                  <option value="faction">按阵营共享</option>
                </select>
              </label>
              <label>
                视野形状
                <select
                  value={s.shape}
                  onChange={(e) => set({ shape: e.target.value as Options["shape"] })}
                >
                  <option value="circle">圆形</option>
                  <option value="cone">锥形</option>
                </select>
              </label>
            </div>
            <div className="tw-pair">
              <label>
                默认视野（格）
                <input
                  type="number"
                  min={0}
                  max={64}
                  value={s.vision}
                  onChange={(e) => set({ vision: +e.target.value })}
                />
              </label>
              {s.shape === "cone" && (
                <label>
                  锥形角度
                  <input
                    type="number"
                    min={15}
                    max={360}
                    value={s.angle}
                    onChange={(e) => set({ angle: +e.target.value })}
                  />
                </label>
              )}
            </div>
            {bool("remember", "保留已探索区域的最后所见")}
          </>
        )}
        {view.policy.downVision === "host" && (
          <label>
            倒地后的视野
            <select
              value={s.downVision}
              onChange={(e) => set({ downVision: e.target.value as Options["downVision"] })}
            >
              <option value="none">失去视野</option>
              <option value="half">半径减半</option>
              <option value="keep">保留视野</option>
            </select>
          </label>
        )}
        {view.policy.downMove === "host" && bool("downMove", "倒地后仍允许移动")}
      </fieldset>
      {investigation && (
        <p>调查员按 MOV 移动。倒地后不能移动，也不再提供视野。沙盘回合与战斗轮分别推进。</p>
      )}
      <p>
        {live
          ? view.supports?.sceneChat
            ? "切换行动方式将重置回合。除行动方式和场景独立聊天外，其余选项仅开团前可改。"
            : "切换行动方式将重置回合。其余选项仅开团前可改。"
          : investigation
            ? "随身光源须由守密人批准。开场后锁定视野和移动设置。"
            : "角色卡公式优先于默认值。光源需经主持审核，分开的场景始终单独显示。"}
      </p>
      {failed && <p role="alert">保存失败，请检查数值范围和最新桌状态。</p>}
      <button
        className="tm-primary"
        onClick={async () => {
          if (await send({ op: "settings", settings: s })) close();
          else setFailed(true);
        }}
      >
        保存{name}设置
      </button>
    </Dialog>
  );
}
