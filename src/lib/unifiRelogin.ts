/**
 * What to do when the controller rejects a request's session (401/403).
 *
 * Many requests share one session, so when it dies they are all rejected at
 * once. Only the first may log in again; the rest must use that new session,
 * or each one logs in and the controller locks the account. A 403 on a session
 * that is only seconds old is a missing permission, which no login fixes.
 */
export const FRESH_SESSION_MS = 60_000;

export function afterRejection<S extends { createdAt: number }>(
  status: number,
  used: S,
  current: S | null,
  now: number = Date.now(),
): "reuse" | "login" | "give-up" {
  if (current && current !== used) return "reuse";
  if (status === 403 && now - used.createdAt < FRESH_SESSION_MS) return "give-up";
  return "login";
}
