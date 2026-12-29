import { useState } from "react";
import { WriteBack } from "./WriteBack";
import {
  available,
  capacity,
  item,
  propose,
  visibleLedger,
  type Draft,
  type Item,
  type Offer,
  type Player,
  type Send,
  type Snapshot,
} from "./model";

type Controls = { snapshot: Snapshot; send: Send };
const blank = { name: "", qty: "1" };
const describe = ({ name, qty }: Item) => `${name} × ${qty}`;

function playerName(players: Player[], id: string) {
  const player = players.find((p) => p.id === id);
  if (!player) return "已离席";
  return players.some((p) => p.id !== id && p.name === player.name)
    ? `${player.name} · ${id.slice(-6)}`
    : player.name;
}

function Recipient({
  label,
  players,
  value,
  change,
}: {
  label: string;
  players: Player[];
  value: string;
  change: (value: string) => void;
}) {
  return (
    <label>
      {label}
      <select
        className="p-select"
        value={players.some((p) => p.id === value) ? value : ""}
        onChange={(e) => change(e.target.value)}
      >
        <option value="">选择玩家</option>
        {players.map((p) => (
          <option key={p.id} value={p.id}>
            {playerName(players, p.id)}
          </option>
        ))}
      </select>
    </label>
  );
}

function Fields({
  label,
  draft,
  change,
  stock,
}: {
  label: string;
  draft: Draft;
  change: (next: Draft) => void;
  stock?: Item[];
}) {
  return (
    <div className="loot-fields">
      <label>
        {label}
        {stock ? (
          <select
            className="p-select"
            value={stock.some((entry) => entry.name === draft.name) ? draft.name : ""}
            onChange={(e) => change({ name: e.target.value, qty: "1" })}
          >
            <option value="">选择物品</option>
            {stock.map((entry) => (
              <option key={entry.name} value={entry.name}>
                {describe(entry)}
              </option>
            ))}
          </select>
        ) : (
          <input
            className="p-input"
            placeholder="物品名称"
            maxLength={60}
            value={draft.name}
            onChange={(e) => change({ ...draft, name: e.target.value })}
          />
        )}
      </label>
      <label>
        数量
        <input
          className="p-input"
          aria-label={`${label}数量`}
          inputMode="numeric"
          maxLength={4}
          value={draft.qty}
          onChange={(e) => change({ ...draft, qty: e.target.value })}
        />
      </label>
    </div>
  );
}

function Drop({ snapshot, send }: Controls) {
  const [draft, change] = useState(blank);
  const entry = item(draft);
  const error =
    typeof entry === "string"
      ? entry
      : !capacity(snapshot.pool, entry)
        ? "掉落池最多 100 种物品，每种最多 9999 件。"
        : "";
  async function submit() {
    if (
      typeof entry !== "string" &&
      !error &&
      (await send({ op: "drop", version: snapshot.version, item: entry }))
    )
      change(blank);
  }
  return (
    <section className="enc-tile">
      <strong>DM · 创建掉落</strong>
      <Fields label="新掉落" {...{ draft, change }} />
      {draft.name && error && <small>{error}</small>}
      <button type="button" className="p-btn small primary" disabled={!!error} onClick={submit}>
        放入公共掉落池
      </button>
    </section>
  );
}

function Collect({
  snapshot,
  send,
  host,
  self,
  reserved,
}: Controls & { host: boolean; self?: Player; reserved: boolean }) {
  const [draft, change] = useState(blank);
  const [to, setTo] = useState("");
  const entry = item(draft);
  const target = snapshot.players.find((p) => p.id === to);
  const error =
    typeof entry === "string"
      ? entry
      : !available(snapshot.pool, entry)
        ? "掉落池中没有足够的物品，请重新选择。"
        : "";
  const full = (player?: Player) =>
    typeof entry !== "string" && !!player?.items && !capacity(player.items, entry);
  async function collect(assign: boolean) {
    if (
      typeof entry === "string" ||
      error ||
      full(assign ? target : self) ||
      (reserved && (!assign || target === self))
    )
      return;
    const base = { item: entry, version: snapshot.version };
    const ok = assign
      ? host && target && (await send({ ...base, op: "assign", to: target.id }))
      : self && (await send({ ...base, op: "pickup", actor: self.id }));
    if (ok) {
      change(blank);
      setTo("");
    }
  }
  return (
    <section className="enc-tile">
      <strong>公共掉落池 · {snapshot.pool.length} 种</strong>
      {!snapshot.pool.length ? (
        <p>还没有掉落。</p>
      ) : (
        <>
          <Stock items={snapshot.pool} />
          {(self || host) && (
            <Fields label="从池中取出" stock={snapshot.pool} {...{ draft, change }} />
          )}
          {draft.name && error && <small>{error}</small>}
          {self && (
            <button
              type="button"
              className="p-btn small primary"
              disabled={!!error || full(self) || reserved}
              onClick={() => collect(false)}
            >
              拾取到我的背包
            </button>
          )}
          {host && (
            <>
              <Recipient label="分配给" players={snapshot.players} value={to} change={setTo} />
              <button
                type="button"
                className="p-btn small"
                disabled={!!error || !target || full(target) || (reserved && target === self)}
                onClick={() => collect(true)}
              >
                直接分配
              </button>
            </>
          )}
          {full(self) && <small>我的背包容量不足。</small>}
          {host && full(target) && <small>分配对象的背包容量不足。</small>}
        </>
      )}
    </section>
  );
}

function Stock({ items }: { items: Item[] }) {
  return (
    <ul className="loot-stock">
      {items.map((entry) => (
        <li key={entry.name}>{describe(entry)}</li>
      ))}
    </ul>
  );
}

function Trade({ snapshot, send, self }: Controls & { self: Player }) {
  const [to, setTo] = useState("");
  const [give, setGive] = useState(blank);
  const [gift, setGift] = useState(false);
  const [want, setWant] = useState(blank);
  const others = snapshot.players.filter((p) => p.id !== self.id);
  const command = propose(snapshot, to, give, gift ? undefined : want);
  async function submit() {
    if (typeof command !== "string" && (await send(command))) {
      setGive(blank);
      setWant(blank);
      setTo("");
      setGift(false);
    }
  }
  return (
    <section className="enc-tile">
      <strong>发起交易</strong>
      {!others.length ? (
        <p>等待另一位玩家入座。</p>
      ) : !self.items?.length ? (
        <p>请先取得可交易的物品。</p>
      ) : (
        <>
          <Recipient label="交易对象" players={others} value={to} change={setTo} />
          <Fields label="给出" draft={give} change={setGive} stock={self.items} />
          <label className="enc-line">
            <input type="checkbox" checked={gift} onChange={(e) => setGift(e.target.checked)} />
            赠送，不需要回礼
          </label>
          {!gift && <Fields label="换取" draft={want} change={setWant} />}
          <p>物品不会锁定。对方接受时才核对库存并交割。</p>
          {to && typeof command === "string" && <small>{command}</small>}
          <button
            type="button"
            className="p-btn primary small"
            disabled={typeof command === "string"}
            onClick={submit}
          >
            {gift ? "发送赠送请求" : "发送交易请求"}
          </button>
        </>
      )}
    </section>
  );
}

function Pending({
  snapshot,
  send,
  offer,
  self,
  reserved,
}: Controls & { offer: Offer; self?: Player; reserved: boolean }) {
  const { give, want, from, to, id } = offer;
  const { players, version } = snapshot;
  const stock = self?.items ?? [];
  const issue = reserved
    ? "请先完成待处理的写卡。"
    : want && !available(stock, want)
      ? "我的背包中没有足够的交换物品。"
      : !capacity(stock, give, want)
        ? "我的背包容量不足。"
        : "";
  return (
    <div className="enc-tile">
      <strong>
        {playerName(players, from)} → {playerName(players, to)}
      </strong>
      <span>
        {want ? `给出 ${describe(give)}，换取 ${describe(want)}` : `赠送 ${describe(give)}`}
      </span>
      {self?.id === to && (
        <>
          {issue && <small>{issue}</small>}
          <div className="enc-line">
            <button
              type="button"
              className="p-btn small primary"
              disabled={!!issue}
              onClick={() => send({ op: "accept", id, actor: self.id, version })}
            >
              {want ? `接受并交出 ${describe(want)}` : "接受赠送"}
            </button>
            <button
              type="button"
              className="p-btn small"
              onClick={() => send({ op: "reject", id, actor: self.id, version })}
            >
              拒绝
            </button>
          </div>
        </>
      )}
      {self?.id === from && (
        <button
          type="button"
          className="p-btn small"
          onClick={() => send({ op: "cancel", id, actor: self.id, version })}
        >
          取消请求
        </button>
      )}
    </div>
  );
}

export function Ledger({
  snapshot,
  host,
  busy,
  send,
  attunement,
  discardPreview,
}: Controls & { host: boolean; busy: boolean; attunement?: boolean; discardPreview?: () => void }) {
  const { self, pending, bags } = visibleLedger(snapshot, host);
  const reserved = !!self && !!discardPreview && snapshot.settlement?.status === "pending";
  return (
    <fieldset className="enc-stack" disabled={busy} aria-busy={busy}>
      {!host && !self && <p>请先带卡入座，再拾取或交易。</p>}
      <div className="enc-grid">
        <Collect {...{ snapshot, send, host, self, reserved }} />
        {host && <Drop {...{ snapshot, send }} />}
        {!!bags.length && (
          <section className="enc-tile">
            <strong>{host ? "玩家背包" : "我的背包"}</strong>
            <div className="enc-stack enc-scroll">
              {bags.map((p) => (
                <div key={p.id}>
                  {playerName(snapshot.players, p.id)}
                  {host && p.id === self?.id && "（我）"}
                  {p.items?.length ? <Stock items={p.items} /> : <p>背包为空。</p>}
                </div>
              ))}
            </div>
          </section>
        )}
        {self && <Trade {...{ snapshot, send, self }} />}
      </div>
      {self && discardPreview && <WriteBack {...{ snapshot, send, discardPreview }} />}
      {self && attunement && (
        <details>
          <summary>如何配置同调？</summary>
          <p>
            打开「桌上角色卡」，选择自己的卡，切换到「编辑模式 ·
            清晰操作」→「背包」→「背包与消耗品」。每件同调物品单独一行，按主持裁定选择魔法效果，设置装备与同调状态，再点「保存修改」。
          </p>
          <p>
            已保存的物品也可用行内操作装备、卸下、同调或解除同调。请核对负重栏的同调件数与效果提示；只填写物品名称不会自动生效。
          </p>
        </details>
      )}
      {(host || self) && <strong>待处理交易 · {pending.length}</strong>}
      {!!pending.length && (
        <div className="enc-grid enc-scroll">
          {pending.map((offer) => (
            <Pending key={offer.id} {...{ snapshot, send, offer, self, reserved }} />
          ))}
        </div>
      )}
    </fieldset>
  );
}
