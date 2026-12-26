import { flushSync } from "react-dom";
import type { Workspace } from "./MapDialogs";

type Action = "save" | "export";
export type StudioMapCommand = Action | KeyboardEvent;
type Prepared = (Workspace & { action: Action; error?: never }) | { action?: never; error: string };

export const focusedField = (root: HTMLElement) =>
  root.querySelector<HTMLInputElement | HTMLTextAreaElement>("input:focus, textarea:focus");

export function prepareStudioMapCommand(
  command: StudioMapCommand,
  running: boolean,
  root: HTMLElement | null,
  design: { readonly current: Workspace | null },
): Prepared | undefined {
  if (typeof command !== "string") {
    const e = command;
    const save = (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s";
    if (!save && !running) return;
    e.stopImmediatePropagation();
    if (save || e.key === "F5") e.preventDefault();
    if (!save || e.repeat || e.isComposing) return;
    command = "save";
  }
  if (
    running ||
    !design.current ||
    !root?.isConnected ||
    root.ownerDocument.querySelector("dialog[open]")
  )
    return;

  // A blur can commit a different project. Finish React's commit before reading the design.
  const input = focusedField(root);
  if (input) {
    if (input.ariaInvalid === "true")
      return { error: `输入无效，请检查${input.title || input.ariaLabel || "当前字段"}。` };
    const numeric = "valueAsNumber" in input && input.type === "number" ? input : null;
    const requested = numeric?.valueAsNumber;
    flushSync(() => input.blur());
    // Cancelling a binding conflict restores the previous controlled coordinate.
    if (numeric && requested !== numeric.valueAsNumber) return;
    if (!design.current || !root.isConnected || root.ownerDocument.querySelector("dialog[open]"))
      return;
  }
  return { action: command, ...design.current };
}
