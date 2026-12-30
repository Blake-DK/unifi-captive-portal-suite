import { createHash } from "node:crypto";

/**
 * Hash-chained audit log. Every row stores
 * SHA-256(previous row's chainHash + canonical serialization of itself), so
 * silently editing or deleting a past row breaks every later link and a
 * verify pass can point at the first broken one.
 *
 * Erasing a guest (GDPR) has to edit past rows. Each such edit is announced by
 * an appended, itself chained `audit.redact` row listing the edited ids and the
 * hash of their new content; the walk accepts exactly those edits. Any other
 * edit, including a later one to a redacted row, is still a break.
 *
 * Honest scope (the roadmap's words): this detects silent tampering with
 * stored rows; it does not stop an attacker who can rewrite the whole chain.
 */

export type ChainRow = {
  createdAt: Date;
  actorType: string;
  actor: string;
  action: string;
  target: string | null;
  detail: unknown;
  ip: string | null;
  outcome: string;
};

/** JSON with recursively sorted object keys. Postgres jsonb does not preserve
 * key order, so the hash must not depend on it; normalizing through
 * JSON.stringify first also applies toJSON (Dates) and drops undefined,
 * matching exactly what gets stored. */
export function stableStringify(v: unknown): string {
  const normalized: unknown = v === undefined ? null : JSON.parse(JSON.stringify(v));
  const sort = (x: unknown): unknown => {
    if (Array.isArray(x)) return x.map(sort);
    if (x !== null && typeof x === "object") {
      return Object.fromEntries(
        Object.entries(x as Record<string, unknown>)
          .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
          .map(([k, val]) => [k, sort(val)]),
      );
    }
    return x;
  };
  return JSON.stringify(sort(normalized));
}

export function canonicalRow(r: ChainRow): string {
  return stableStringify([
    r.createdAt.toISOString(),
    r.actorType,
    r.actor,
    r.action,
    r.target ?? null,
    r.detail ?? null,
    r.ip ?? null,
    r.outcome,
  ]);
}

export function chainHashOf(prevHash: string | null, row: ChainRow): string {
  return createHash("sha256").update(`${prevHash ?? ""}\n${canonicalRow(row)}`).digest("hex");
}

export const REDACT_ACTION = "audit.redact";

/** The id → new-hash map carried by a redaction record (empty if malformed). */
export function redactedHashes(row: Pick<ChainRow, "actorType" | "action" | "detail">): Map<number, string> {
  const rows =
    row.actorType === "system" && row.action === REDACT_ACTION
      ? (row.detail as { rows?: unknown } | null)?.rows
      : null;
  if (!rows || typeof rows !== "object") return new Map();
  return new Map(
    Object.entries(rows as Record<string, unknown>).flatMap(([id, h]) =>
      typeof h === "string" ? [[Number(id), h] as [number, string]] : [],
    ),
  );
}

export type ChainWalkState = {
  /** Stored hash of the last hashed row seen (the chain tip so far). */
  prevHash: string | null;
  /** Whether a hashed row has been seen yet (the anchor). */
  anchored: boolean;
  /** Rows whose hash was recomputed and matched. */
  checked: number;
  /** Pre-feature rows without a hash — reported, never treated as tampering. */
  unverifiable: number;
  /** Edited rows whose edit a later redaction record vouches for. */
  redacted: number;
  /** Rows whose link failed, by id, with the hash of their current content.
   * Only a break once the walk is finished: a redaction record may follow. */
  mismatched: ReadonlyMap<number, string>;
};

export function initialChainWalk(): ChainWalkState {
  return { prevHash: null, anchored: false, checked: 0, unverifiable: 0, redacted: 0, mismatched: new Map() };
}

/**
 * Fold one page of rows (id ascending) into the walk. The first hashed row
 * is the anchor: retention may have pruned its predecessor, so its stored
 * hash is trusted rather than recomputed. Every later row must recompute
 * from the stored hash before it — a mismatch, or a hashless row after the
 * anchor, is a break unless a later redaction record accounts for it. Read the
 * verdict with firstBreakId() after the last page.
 */
export function walkChain(
  state: ChainWalkState,
  rows: (ChainRow & { id: number; chainHash: string | null })[],
): ChainWalkState {
  const mismatched = new Map(state.mismatched);
  const s = { ...state, mismatched };
  for (const row of rows) {
    if (row.chainHash === null) {
      if (s.anchored) {
        mismatched.set(row.id, ""); // post-anchor rows are always written hashed
      } else {
        s.unverifiable++;
      }
      continue;
    }
    if (!s.anchored) {
      s.anchored = true;
      s.prevHash = row.chainHash;
      s.unverifiable++; // the anchor itself cannot be recomputed
      continue;
    }
    const actual = chainHashOf(s.prevHash, row);
    // Either way the next row was chained from the STORED hash.
    s.prevHash = row.chainHash;
    if (actual !== row.chainHash) {
      mismatched.set(row.id, actual);
      continue;
    }
    s.checked++;
    // Only a record that verified itself can vouch for others.
    for (const [id, hash] of redactedHashes(row)) {
      if (mismatched.get(id) === hash) {
        mismatched.delete(id);
        s.redacted++;
      }
    }
  }
  return s;
}

/** The first tampered row, or null if the (fully walked) chain holds. */
export function firstBreakId(state: ChainWalkState): number | null {
  return state.mismatched.size > 0 ? Math.min(...state.mismatched.keys()) : null;
}
