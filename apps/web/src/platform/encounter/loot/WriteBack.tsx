import { useState } from "react";
import {
  previewCommand,
  writeCommand,
  type Draft,
  type Item,
  type Send,
  type Snapshot,
} from "./model";

type Props = { snapshot: Snapshot; send: Send; discardPreview: () => void };

function PickItems({
  snapshot,
  send,
  stock,
}: Pick<Props, "snapshot" | "send"> & { stock: Item[] }) {
  const [drafts, change] = useState<Draft[]>([]);
  const command = previewCommand(snapshot, drafts);
  return (
    <>
      <p>勾选要从桌内背包转出的物品，可修改数量。预览不写卡。</p>
      <div className="enc-scroll">
        {stock.map(({ name, qty }) => {
          const selected = drafts.find((d) => d.name === name);
          return (
            <div className="loot-fields loot-pick" key={name}>
              <label>
                <input
                  type="checkbox"
                  aria-label={`写入 ${name}`}
                  checked={!!selected}
                  onChange={(e) =>
                    change(
                      e.target.checked
                        ? [...drafts, { name, qty: String(qty) }]
                        : drafts.filter((d) => d.name !== name),
                    )
                  }
                />
                <span>
                  {name} × {qty}
                </span>
              </label>
              {selected && (
                <input
                  className="p-input"
                  aria-label={`${name} 写入数量`}
                  inputMode="numeric"
                  maxLength={4}
                  value={selected.qty}
                  onChange={(e) =>
                    change(drafts.map((d) => (d.name === name ? { name, qty: e.target.value } : d)))
                  }
                />
              )}
            </div>
          );
        })}
      </div>
      {typeof command === "string" && <small>{command}</small>}
      <button
        type="button"
        className="p-btn small"
        disabled={typeof command === "string"}
        onClick={() => typeof command !== "string" && send(command)}
      >
        预览写入
      </button>
    </>
  );
}

const statusText = {
  applied: "已写入角色卡，请在桌上角色卡的背包中核对。",
  conflict: "角色卡已变化，物品已退回桌内背包。请核对后重新预览。",
  pending: "写卡待完成。请先刷新库存核对结果，仍待处理时可继续原记录，不要另行添加物品。",
  review: "写入结果待人工核对，相关物品已隔离。请与主持核对角色卡，勿重复添加。",
};

export function WriteBack({ snapshot, send, discardPreview }: Props) {
  const { preview, settlement } = snapshot;
  const self = snapshot.players.find((p) => p.id === snapshot.me);
  if (!self?.items || (!self.items.length && !settlement)) return null;
  const command = writeCommand(snapshot);
  return (
    <section className="enc-tile" aria-label="战利品写卡">
      <strong>写入我的角色卡 · {self.name}</strong>
      {settlement && (
        <div role="status">
          <b>最近写卡 · {settlement.id.slice(-6)}</b>
          <p>{statusText[settlement.status]}</p>
          <ul className="loot-stock">
            {settlement.items.map(({ name, qty }) => (
              <li key={name}>
                {name} × {qty}
              </li>
            ))}
          </ul>
        </div>
      )}
      {command?.op === "recover" ? (
        <button type="button" className="p-btn small" onClick={() => send(command)}>
          继续完成写卡
        </button>
      ) : command?.op === "confirm" && preview ? (
        <>
          <div role="status">
            <b>写卡预览 · 卡片 v{preview.cardVersion}</b>
            <p>
              背包行数：{preview.before} → {preview.after} / 100
            </p>
            <ul className="loot-stock">
              {preview.items.map(({ name, qty }) => (
                <li key={name}>
                  {name} × {qty}
                </li>
              ))}
            </ul>
          </div>
          <p>
            确认后从桌内扣除以上物品，并在永久角色卡逐种新增普通物品行。不合并同名行，不自动同调，钱币也只记为物品。
          </p>
          <div className="enc-line">
            <button type="button" className="p-btn small" onClick={discardPreview}>
              取消预览
            </button>
            <button type="button" className="p-btn small primary" onClick={() => send(command)}>
              确认写入角色卡
            </button>
          </div>
        </>
      ) : (
        settlement?.status !== "review" &&
        !!self.items.length && (
          <PickItems key={snapshot.version} {...{ snapshot, send }} stock={self.items} />
        )
      )}
    </section>
  );
}
