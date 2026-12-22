import { useState, type ReactNode } from "react";
import { Crosshair, X } from "lucide-react";
import type { Point } from "../../model";
import type { Editor } from "../types";

export type Field<T> = { value: T; onChange: (value: T) => void };
export type Setting<T> = Field<T> & { editor: Editor };

export function IconButton({
  label,
  children,
  disabled,
  onClick,
}: {
  label: string;
  children: ReactNode;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className="ei-icon"
      title={label}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

export function NumberField({
  label,
  value,
  onChange,
  min,
  max,
  decimal,
  deferred,
  exclusiveMax,
}: Field<number> & {
  label: string;
  min: number;
  max: number;
  decimal?: boolean;
  deferred?: boolean;
  exclusiveMax?: boolean;
}) {
  // Keep partial numbers local. Map coordinates can prompt for a conflict, so commit them once.
  const [draft, setDraft] = useState<{ text: string; base: number }>();
  const text = draft?.base === value ? draft.text : String(value);
  const valid = (number: number) =>
    number >= min &&
    (exclusiveMax ? number < max : number <= max) &&
    (decimal || Number.isInteger(number));
  return (
    <input
      type="number"
      aria-label={label}
      min={min}
      max={max}
      step={decimal ? "any" : 1}
      value={text}
      required
      aria-invalid={text === "" || !valid(Number(text))}
      title={`${label}：${min}–${max}${exclusiveMax ? "（不含上限）" : ""}${decimal ? "" : "，整数"}`}
      onChange={({ currentTarget: input }) => {
        const next = input.valueAsNumber;
        const commit = !deferred && valid(next) && next !== value;
        setDraft({ text: input.value, base: commit ? next : value });
        if (commit) onChange(next);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter" && !e.nativeEvent.isComposing) e.currentTarget.blur();
        if (e.key === "Escape") setDraft(undefined);
      }}
      onBlur={({ currentTarget: input }) => {
        const next = input.valueAsNumber;
        setDraft(undefined);
        if (deferred && draft?.base === value && valid(next) && next !== value) onChange(next);
      }}
    />
  );
}

export const sceneFor = (editor: Editor, id: string) =>
  editor.project.rooms.find((room) => room.id === id)?.history.scene;

export function SceneField({
  editor,
  value,
  onChange,
  label = "场景",
}: Setting<string> & { label?: string }) {
  const home = editor.current?.home ?? editor.project.active;
  const rooms = [...editor.project.rooms].sort(
    (a, b) => Number(b.id === home) - Number(a.id === home),
  );
  return (
    <label className="ei-field">
      {label}
      <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
        {!sceneFor(editor, value) && (
          <option value={value} disabled>
            场景缺失
          </option>
        )}
        {rooms.map(({ id, history }) => (
          <option key={id} value={id}>
            {history.scene.name}
          </option>
        ))}
      </select>
    </label>
  );
}

export function PointFields({
  editor,
  value,
  onChange,
  scene,
  free,
  zone,
}: Setting<Point> & { scene: string; free?: boolean; zone?: boolean }) {
  const map = sceneFor(editor, scene);
  function bounds(size = 256) {
    if (free) return { decimal: true, min: -0.5, max: size - 0.5, exclusiveMax: true };
    if (zone)
      return { decimal: true, min: 0, max: Math.min(255, size - 0.5), exclusiveMax: size < 256 };
    return { min: 0, max: size - 1 };
  }
  return (
    <div className="ei-point">
      <label>
        X
        <NumberField
          value={value.x}
          label="X · 列"
          deferred
          {...bounds(map?.width)}
          onChange={(x) => onChange({ x, y: value.y })}
        />
      </label>
      <label>
        Y
        <NumberField
          value={value.y}
          label="Y · 行"
          deferred
          {...bounds(map?.height)}
          onChange={(y) => onChange({ x: value.x, y })}
        />
      </label>
      <button
        type="button"
        className="ei-outline"
        disabled={!map}
        onClick={() => (editor.picking ? editor.cancelPick() : editor.pick(scene, onChange))}
      >
        {editor.picking ? (
          <>
            <X />
            取消取点
          </>
        ) : (
          <>
            <Crosshair />
            地图取点
          </>
        )}
      </button>
    </div>
  );
}
