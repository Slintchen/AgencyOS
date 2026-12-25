import {
  checkStepTree as check,
  walkTree as walk,
  type Report,
} from "../../../../../../../packages/studio-core/mapBook.js";
import type { Condition, Script, Step } from "../types";

export { fail, validId, type Report } from "../../../../../../../packages/studio-core/mapBook.js";

export const walkTree: (
  event: Script,
  root: string,
  report: Report,
  visit?: {
    step: (item: Step, path: string) => void;
    condition: (condition: Condition, path: string, stepId: string) => void;
  },
) => void = walk<Step, Condition>;

export const checkStepTree: (event: Script) => void = check;
