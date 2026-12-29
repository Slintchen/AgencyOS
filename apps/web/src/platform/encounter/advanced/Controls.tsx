import { useState } from "react";
import type { Send, Snapshot } from "../model";
import { confirmationKey, type Preview } from "./model";

export type Controls = { snapshot: Snapshot; send: Send; busy: boolean };

export function Review({
  snapshot,
  send,
  busy,
  preview,
  label,
}: Controls & { preview: Preview; label: string }) {
  if (typeof preview === "string") return <small role="status">{preview}</small>;
  if (busy) return null;
  // A poll may update either card or the board without changing the encounter version.
  return (
    <Confirm key={confirmationKey(snapshot, preview)} preview={preview} send={send} label={label} />
  );
}

function Confirm({
  preview,
  send,
  label,
}: {
  preview: Exclude<Preview, string>;
  send: Send;
  label: string;
}) {
  const [armed, setArmed] = useState(false);
  if (!armed)
    return (
      <button type="button" className="p-btn" onClick={() => setArmed(true)}>
        核对{label}
      </button>
    );
  return (
    <div className="enc-tile" role="group" aria-label={`核对${label}`}>
      <strong role="status">{preview.summary}</strong>
      <div className="enc-line">
        <button type="button" className="p-btn" onClick={() => setArmed(false)}>
          取消
        </button>
        <button
          type="button"
          className="p-btn primary"
          onClick={() => {
            setArmed(false);
            void send(preview.command);
          }}
        >
          确认{label}
        </button>
      </div>
    </div>
  );
}

export function Choice({
  label,
  value,
  select,
  options,
}: {
  label: string;
  value: string;
  select: (value: string) => void;
  options: { id: string; name: string }[];
}) {
  return (
    <label className="enc-stack">
      {label}
      <select
        className="p-select"
        aria-label={label}
        value={options.some((o) => o.id === value) ? value : ""}
        onChange={(e) => select(e.target.value)}
        disabled={!options.length}
      >
        <option value="">{options.length ? "请选择" : "暂无可选项"}</option>
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.name}
          </option>
        ))}
      </select>
    </label>
  );
}

export function Note({
  label,
  value,
  change,
}: {
  label: string;
  value: string;
  change: (text: string) => void;
}) {
  return (
    <label className="enc-stack">
      {label}
      <textarea
        className="p-textarea"
        rows={2}
        maxLength={240}
        aria-label={label}
        placeholder="必填 · 最多 240 字"
        value={value}
        onChange={(e) => change(e.target.value)}
      />
    </label>
  );
}
