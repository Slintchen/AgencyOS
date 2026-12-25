export function validId(id: string, max?: number): boolean;
export function fail(path: string, message: string): never;
export type Report = (path: string, message: string, stepId?: string) => void;
export function walkTree<Step, Condition>(
  event: { triggers: { id: string }[]; steps: Step[] },
  root: string,
  report: Report,
  visit?: {
    step: (item: Step, path: string) => void;
    condition: (condition: Condition, path: string, stepId: string) => void;
  },
): void;
export function checkStepTree(event: { triggers: { id: string }[]; steps: unknown[] }): void;
export function payload(value: unknown, path: string): void;
export function parseBook<Raw>(raw: Raw, portable?: boolean): Raw;
