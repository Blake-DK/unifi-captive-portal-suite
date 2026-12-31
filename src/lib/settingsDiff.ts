/**
 * Only the settings that differ from what this page loaded. Every settings page
 * holds a copy of ALL settings; posting the whole copy would put back old
 * values for fields another page or admin has changed since.
 */
export function changedSettings<T extends Record<string, unknown>>(
  saved: T | null,
  current: T,
): Partial<T> {
  if (!saved) return current;
  return Object.fromEntries(
    Object.entries(current).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(saved[k])),
  ) as Partial<T>;
}

/** Server side of the same rule: drop every field the request did not send, so
 * its fallback value never overwrites the stored one. */
export function onlySent(
  data: Record<string, unknown>,
  body: Record<string, unknown>,
): Record<string, unknown> {
  return Object.fromEntries(Object.entries(data).filter(([k]) => Object.hasOwn(body, k)));
}
