/**
 * Which of our own rules already on the controller would defeat a new apply.
 *
 * Rules are matched top to bottom and an apply can only add at the bottom, so
 * two things go wrong on a re-apply: a rule the plan no longer contains keeps
 * deciding (an old "Allow Guest → Portal" after Guest was unticked), and a new
 * ALLOW lands underneath the BLOCK it is an exception to.
 */

export type ReapplyPlanned = { name: string; allow: boolean; chain?: string };
export type ReapplyExisting = { name: string; index: number; enabled: boolean; chain?: string };

/** Written by this planner — not by hand, and not by the PCI check, whose
 * blocks share the prefix but are not part of this plan. */
function fromThisPlanner(name: string): boolean {
  if (!/^Portal: (Allow|Block|Isolate) /.test(name)) return false;
  const pci = /^Portal: Block (PCI .* → |.* → PCI )/.test(name);
  return !pci || /→ (Portal|Traefik|Portal \(via Traefik\))$/.test(name);
}

/** Names of the rules to remove first; empty = safe to apply. */
export function reapplyConflicts(planned: ReapplyPlanned[], existing: ReapplyExisting[]): string[] {
  const plannedNames = new Set(planned.map((p) => p.name));
  const live = existing.filter((e) => e.enabled);
  const out = new Set(
    live.filter((e) => fromThisPlanner(e.name) && !plannedNames.has(e.name)).map((e) => e.name),
  );

  const key = (r: { name: string; chain?: string }) => `${r.chain ?? ""}|${r.name}`;
  const indexOf = new Map(live.map((e) => [key(e), e.index]));
  // Not on the controller yet = will be appended below everything.
  const position = (p: ReapplyPlanned) => indexOf.get(key(p)) ?? Infinity;
  for (const block of planned) {
    const at = block.allow ? Infinity : position(block);
    if (at === Infinity) continue;
    if (planned.some((p) => p.allow && p.chain === block.chain && position(p) > at)) out.add(block.name);
  }
  return [...out];
}
