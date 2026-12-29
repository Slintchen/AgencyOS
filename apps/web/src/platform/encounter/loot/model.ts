export type Item = { name: string; qty: number };
export type Player = { id: string; name: string; items?: Item[] };
export type Offer = { id: string; from: string; to: string; give: Item; want?: Item };
export type Preview = {
  id: string;
  cardVersion: number;
  items: Item[];
  before: number;
  after: number;
};
export type Settlement = {
  id: string;
  items: Item[];
  status: "applied" | "conflict" | "pending" | "review";
};
export type Snapshot = {
  version: number;
  me?: string;
  players: Player[];
  pool: Item[];
  offers: Offer[];
  preview?: Preview;
  settlement?: Settlement;
};
export type Command = { version: number } & (
  | { op: "drop"; item: Item }
  | { op: "assign"; to: string; item: Item }
  | { op: "pickup"; actor: string; item: Item }
  | { op: "offer"; actor: string; to: string; give: Item; want?: Item }
  | { op: "accept" | "reject" | "cancel"; actor: string; id: string }
  | { op: "preview"; actor: string; items: Item[] }
  | { op: "confirm"; actor: string; id: string; cardVersion: number }
  | { op: "recover"; actor: string; id: string }
);
export type Draft = { name: string; qty: string };
export type Send = (command: Command) => Promise<boolean>;

export function item({ name, qty }: Draft): Item | string {
  if (!name.trim() || name.trim().length > 60 || /[\p{Cc}\p{Bidi_Control}\p{Cs}]/u.test(name))
    return "名称须为 1–60 字，不能含控制符。";
  if (!/^\d{1,4}$/.test(qty) || Number(qty) < 1) return "数量须为 1–9999 的整数。";
  return { name: name.trim(), qty: Number(qty) };
}

// Check only stock visible to the acting player; never probe a trade partner's inventory.
export function available(items: Item[], request: Item) {
  return (items.find((entry) => entry.name === request.name)?.qty ?? 0) >= request.qty;
}

export function capacity(items: Item[], incoming: Item, outgoing?: Item) {
  const stack = items.find((entry) => entry.name === incoming.name);
  if (stack) return stack.qty + incoming.qty <= 9999;
  return (
    items.length < 100 ||
    (!!outgoing &&
      items.some((entry) => entry.name === outgoing.name && entry.qty === outgoing.qty))
  );
}

export function propose(
  snapshot: Snapshot,
  to: string,
  give: Draft,
  want?: Draft,
): Command | string {
  const { me, version, players, offers } = snapshot;
  const items = me && players.find((player) => player.id === me)?.items;
  if (!me || !items) return "请先带卡入座。";
  if (me === to || !players.some((player) => player.id === to)) return "请选择另一位在座玩家。";
  if (offers.filter((offer) => offer.from === me).length >= 10) return "最多同时发出 10 笔交易。";
  const giving = item(give);
  if (typeof giving === "string") return `给出：${giving}`;
  if (!available(items, giving)) return "背包中没有足够的物品。";
  const receiving = want && item(want);
  if (typeof receiving === "string") return `换取：${receiving}`;
  if (receiving?.name === giving.name) return "不能交换同名物品。";
  return {
    op: "offer",
    version,
    actor: me,
    to,
    give: giving,
    ...(receiving && { want: receiving }),
  };
}

export function visibleLedger(snapshot: Snapshot, host: boolean) {
  const { players, offers } = snapshot;
  const self = players.find((player) => player.id === snapshot.me);
  const pending = offers.filter(({ from, to }) => host || from === self?.id || to === self?.id);
  const bags = host ? players : self ? [self] : [];
  return { self, pending, bags };
}

export function previewCommand(snapshot: Snapshot, drafts: Draft[]): Command | string {
  const { self } = visibleLedger(snapshot, false);
  if (!self?.items) return "请先带卡入座。";
  if (snapshot.settlement?.status === "pending" || snapshot.settlement?.status === "review")
    return "请先核对上次写卡记录。";
  if (!drafts.length) return "请勾选要写入的物品。";
  const items: Item[] = [];
  for (const draft of drafts) {
    const entry = item(draft);
    if (typeof entry === "string") return `${draft.name}：${entry}`;
    if (items.some((i) => i.name === entry.name)) return "同一物品只能勾选一次。";
    if (!available(self.items, entry)) return `${entry.name}：桌内库存不足。`;
    items.push(entry);
  }
  return { op: "preview", version: snapshot.version, actor: self.id, items };
}

// Only a successful explicit preview may open the confirmation step. Polls can retain
// that exact preview, but never create a new one, rebase it, or transfer it to another card.
export function syncLoot(
  previous: Snapshot | undefined,
  data: Snapshot,
  command?: Command,
): Snapshot {
  if (previous && previous.version > data.version && previous.me === data.me)
    return command ? { ...previous, preview: undefined } : previous;
  const { preview, ...next } = data;
  const candidate = command
    ? command.op === "preview" && command.actor === next.me && preview
    : previous?.version === next.version && previous.me === next.me && previous.preview;
  if (
    !candidate ||
    !candidate.id ||
    !Number.isSafeInteger(candidate.cardVersion) ||
    candidate.cardVersion < 0 ||
    !candidate.items?.length ||
    !Number.isSafeInteger(candidate.before) ||
    candidate.before < 0 ||
    candidate.after !== candidate.before + candidate.items.length ||
    candidate.after > 100
  )
    return next;
  const checked = previewCommand(
    next,
    candidate.items.map(({ name, qty }) => ({ name, qty: String(qty) })),
  );
  if (typeof checked === "string") return next;
  if (
    command?.op === "preview" &&
    (command.items.length !== candidate.items.length ||
      command.items.some(
        (entry) => !candidate.items.some((i) => i.name === entry.name && i.qty === entry.qty),
      ))
  )
    return next;
  return { ...next, preview: candidate };
}

export function writeCommand(snapshot: Snapshot): Command | undefined {
  const { self } = visibleLedger(snapshot, false);
  if (!self?.items) return;
  const { settlement, preview, version } = snapshot;
  if (settlement?.status === "pending")
    return { op: "recover", actor: self.id, version, id: settlement.id };
  if (settlement?.status === "review" || !preview) return;
  return {
    op: "confirm",
    actor: self.id,
    version,
    id: preview.id,
    cardVersion: preview.cardVersion,
  };
}
