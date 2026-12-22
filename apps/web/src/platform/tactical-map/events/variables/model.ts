import type { Book, Ref, Value, ValueType } from "../types";

export const typeLabels: Record<ValueType, string> = {
  boolean: "真值",
  int: "整数",
  float: "浮点数",
  double: "双精度",
  string: "字符串",
};

export const builtins = [
  { variable: "round", name: "当前回合", type: "int" },
  { variable: "current_time", name: "当前时间", type: "string" },
] as const;

export function variableType(book: Book, ref: Ref): ValueType | undefined {
  const builtin = builtins.find((v) => v.variable === ref.variable);
  if (builtin) return ref.scene === undefined ? builtin.type : undefined;
  const matches = book.variables.filter((v) => v.id === ref.variable && v.scene === ref.scene);
  return matches.length === 1 ? matches[0].type : undefined;
}

export function defaultValue(type: ValueType): Value {
  return type === "boolean" ? false : type === "string" ? "" : 0;
}

export function validValue(type: ValueType, value: unknown): value is Value {
  if (type === "boolean") return typeof value === "boolean";
  if (type === "string") return typeof value === "string" && value.length <= 4_000;
  if (typeof value !== "number") return false;
  if (type === "int") return Number.isSafeInteger(value);
  if (type === "float") return Number.isFinite(Math.fround(value));
  return type === "double" && Number.isFinite(value);
}

export function formatOffset(minutes: number) {
  const absolute = Math.abs(minutes);
  const hours = String(Math.floor(absolute / 60)).padStart(2, "0");
  return `${minutes < 0 ? "-" : "+"}${hours}:${String(absolute % 60).padStart(2, "0")}`;
}

export function formatOffsetTime(now: string | Date | number, offsetMinutes: number): string {
  const local = new Date(new Date(now).getTime() + offsetMinutes * 60_000);
  return local.toISOString().slice(0, 19) + formatOffset(offsetMinutes);
}

// Accept signed hours as well as hh:mm so even a one-minute offset round-trips exactly.
export function parseOffset(input: string): number | undefined {
  const text = input.trim().replace(/^−/, "-");
  const clock = /^([+-]?)(\d{1,2}):([0-5]\d)$/.exec(text);
  if (!clock && !/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(text)) return undefined;
  const minutes = clock
    ? (clock[1] === "-" ? -1 : 1) * (Number(clock[2]) * 60 + Number(clock[3]))
    : Number(text) * 60;
  const whole = Math.round(minutes);
  if (Math.abs(minutes) > 840 || Math.abs(whole - minutes) > 1e-9) return undefined;
  return whole || 0;
}
