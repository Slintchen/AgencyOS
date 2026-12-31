/** Only dice syntax and opaque, currently selectable check IDs belong in this store. */
export function diceBookKey(
  user: string | undefined,
  room: string | undefined,
  mode: "free" | "custom" | "check" | "ta",
  card?: string,
) {
  return user && room ? `agencyos.dice.v1:${JSON.stringify([user, room, mode, card])}` : "";
}

export function diceExpression(input: string, custom = false): string {
  if (input.length > 200) return "";
  const value = input
    .trim()
    .toLowerCase()
    .replace(/[ \t]+/g, "");
  if (custom) {
    const match = /^(\d{1,3})d(\d{1,4})$/.exec(value);
    return match && +match[1] >= 1 && +match[1] <= 100 && +match[2] >= 2 && +match[2] <= 1000
      ? value
      : "";
  }
  // A deliberately narrower grammar than chat: never accept a command prefix or a reason.
  return /^(?:\d*d\d+(?:k[hl]\d+)?)(?:[+-](?:\d*d\d+(?:k[hl]\d+)?|\d+))*$/.test(value) ? value : "";
}

const limit = 8;
type Book = { recent: string[]; favorites: string[] };

function safeEntry(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= 200 &&
    (diceExpression(value) === value ||
      /^(?:sanity|luck|direct_conflict|(?:skill|attribute|ability|quality):[\w.:-]+)$/.test(value))
  );
}

export function readBook(scope: string): Book {
  const list = (values: unknown): string[] =>
    Array.isArray(values) ? [...new Set(values.filter(safeEntry))].slice(0, limit) : [];
  try {
    const data = scope && JSON.parse(localStorage.getItem(scope) ?? "null");
    return { recent: list(data?.recent), favorites: list(data?.favorites) };
  } catch {
    return { recent: [], favorites: [] };
  }
}

export function changeBook(
  scope: string,
  field: keyof Book,
  value: string,
  selectable?: (id: string) => boolean,
) {
  if (!scope || !safeEntry(value) || (selectable && !selectable(value))) return false;
  const book = readBook(scope);
  if (selectable) book[field] = book[field].filter(selectable);
  const remaining = book[field].filter((v) => v !== value);
  if (field === "favorites" && remaining.length !== book[field].length) {
    book.favorites = remaining;
  } else {
    if (field === "favorites" && remaining.length >= limit) return false;
    book[field] = [value, ...remaining].slice(0, limit);
  }
  try {
    localStorage.setItem(scope, JSON.stringify(book));
    return true;
  } catch {
    return false;
  }
}

/** This signal reports request completion, not the outcome of the character's check. */
export function reportRoll(status: "success" | "failure", scope?: string, value?: string) {
  if (status === "success" && scope && value) changeBook(scope, "recent", value);
  window.dispatchEvent(new CustomEvent("agency:roll", { detail: status }));
}
