/**
 * Minutes until the longest-running of these active registrations ends:
 * 0 = never expires (the durationMin convention), null = nothing active.
 */
export function remainingAccessMin(
  active: { authorizedAt: Date; durationMin: number }[],
  now = Date.now(),
): number | null {
  if (active.length === 0) return null;
  if (active.some((r) => r.durationMin <= 0)) return 0;
  const end = Math.max(...active.map((r) => r.authorizedAt.getTime() + r.durationMin * 60_000));
  const left = Math.floor((end - now) / 60_000);
  return left >= 1 ? left : null;
}
