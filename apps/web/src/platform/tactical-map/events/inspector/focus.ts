import { useCallback, useLayoutEffect, useState } from "react";
import type { Issue } from "../types";

// Diagnostics carry array indices, but edits and reordering must keep following the selected id.
// Reopen on a fresh request (even the same path), not when the user manually changes the select.
export function useIssueSelection(issue?: Issue, id?: string) {
  const [selected, select] = useState<string>();
  useLayoutEffect(() => {
    if (issue && id !== undefined) select(id);
  }, [issue, id]);
  return [selected, select] as const;
}

export function useIssueTarget(issue?: Issue) {
  return useCallback(
    (target: HTMLSelectElement | null) => {
      if (!target || !issue) return;
      const details = target.closest("details");
      if (details) details.open = true;
      target.scrollIntoView({ block: "center", inline: "nearest" });
      target.focus({ preventScroll: true });
    },
    [issue],
  );
}
