import type { AccountProfile } from "../api";

// Untouched fields are absent: they follow the latest server profile even while a draft is open.
export function editProfileDraft(
  draft: Partial<AccountProfile>,
  profile: AccountProfile,
  field: keyof AccountProfile,
  value: string,
) {
  const next = { ...draft };
  if (value === profile[field]) delete next[field];
  else next[field] = value;
  return next;
}

export function profileChanges(
  profile: AccountProfile,
  draft: Partial<AccountProfile>,
): Partial<AccountProfile> {
  const changes: Partial<AccountProfile> = {};
  for (const field of ["displayName", "signature"] as const) {
    const value = draft[field]?.trim();
    if (value !== undefined && value !== profile[field]) changes[field] = value;
  }
  return changes;
}
