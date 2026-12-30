import type { ChainRow } from "./auditChain";

export const TOMBSTONE = "erased";

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * An audit row with a guest's phone and email replaced by a tombstone wherever
 * they occur (actor, target, anywhere in detail) — or null if the row doesn't
 * mention them. On the guest's own actions the IP address and device label go too.
 */
export function redactAuditRow<T extends ChainRow>(row: T, phone: string, emails: string[]): T | null {
  // Whole identifiers only: a short number must not match inside a longer one.
  const re = new RegExp(
    `(?<![\\p{L}\\p{N}])(?:${[phone, ...emails].filter(Boolean).map(escapeRe).join("|")})(?![\\p{L}\\p{N}])`,
    "giu",
  );
  let hit = false;
  const scrub = (v: unknown): unknown => {
    if (typeof v === "string") {
      const out = v.replace(re, TOMBSTONE);
      if (out !== v) hit = true;
      return out;
    }
    if (Array.isArray(v)) return v.map(scrub);
    if (v !== null && typeof v === "object") {
      return Object.fromEntries(Object.entries(v).map(([k, x]) => [scrub(k) as string, scrub(x)]));
    }
    return v;
  };

  const own = row.actorType === "guest" && row.actor === phone;
  const out: T = {
    ...row,
    actor: row.actorType === "guest" ? (scrub(row.actor) as string) : row.actor,
    target: scrub(row.target) as string | null,
    detail: scrub(row.detail),
  };
  if (own) {
    out.ip = null;
    const d = out.detail as Record<string, unknown> | null;
    if (d && typeof d === "object" && d.label) out.detail = { ...d, label: TOMBSTONE };
  }
  return hit ? out : null;
}
