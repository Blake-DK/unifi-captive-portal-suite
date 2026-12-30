import type { AuditLog, Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { appendChained, lockAuditChain } from "./audit";
import { chainHashOf, REDACT_ACTION, redactedHashes } from "./auditChain";
import { redactAuditRow } from "./auditRedact";
import { canonicalizeMac } from "./mac";
import { blockStation } from "./unifi";

/**
 * GDPR data-subject operations keyed by a guest's phone (the account key).
 *
 * - `exportDataSubject` gathers everything the app holds about the subject for
 *   a Subject Access Request (SAR): registrations, sponsor requests, the email
 *   log and the audit-log entries that mention them.
 * - `eraseDataSubject` is the right-to-erasure action: it blocks every device
 *   MAC the subject used (UniFi block-sta — disconnects and refuses
 *   reconnection — recorded as a blocked device so it can't quietly come back),
 *   deletes their registrations, sponsor requests and email-log rows, and
 *   replaces their phone and email in the audit log (so the accountability
 *   trail of *actions* survives without the personal identifiers). The edited
 *   audit rows are announced in the hash chain, see auditChain.ts. It returns
 *   the MACs involved so the caller can flag the manual controller-side scrub
 *   (UniFi keeps its own MAC / session / DPI history that this app cannot reach).
 */

const GDPR_BLOCK_REASON = "Blocked on GDPR data request";

/** BigInt fields (byte counters) aren't JSON-serialisable — stringify them. */
function serialisable(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) out[k] = typeof v === "bigint" ? v.toString() : v;
  return out;
}

type Db = Prisma.TransactionClient;

/** Everything held under this phone number. */
async function findSubject(db: Db, phone: string) {
  const registrations = await db.guestRegistration.findMany({
    where: { phone },
    orderBy: { authorizedAt: "asc" },
  });
  const sponsorRequests = await db.sponsorRequest.findMany({
    where: { phone },
    orderBy: { createdAt: "asc" },
    omit: { tokenHash: true },
  });

  const emails = [
    ...new Set(
      [
        ...registrations.map((r) => r.email),
        ...sponsorRequests.map((r) => (r.payload as { email?: unknown } | null)?.email),
      ].flatMap((e) => (typeof e === "string" && e.trim() ? [e.trim().toLowerCase()] : [])),
    ),
  ];
  // Mail to the guest, and the approval mails naming them in the subject.
  const names = [...new Set(sponsorRequests.map((r) => `${r.firstName} ${r.lastName}`.trim()))];
  const emailLogWhere: Prisma.EmailLogWhereInput = {
    OR: [
      ...emails.map((to) => ({
        to: { equals: to, mode: "insensitive" as const },
        kind: { in: ["verify", "expiry"] },
      })),
      ...names.map((n) => ({ kind: "sponsor", subject: { endsWith: `WiFi access request from ${n}` } })),
    ],
  };
  const emailLog = await db.emailLog.findMany({ where: emailLogWhere, orderBy: { createdAt: "asc" } });

  // Coarse match in SQL (detail is JSON); redactAuditRow decides.
  const like = [phone, ...emails].map((v) => `%${v.replace(/[\\%_]/g, "\\$&")}%`);
  const ids = await db.$queryRaw<{ id: number }[]>`
    SELECT "id" FROM "AuditLog"
    WHERE "actor" = ${phone} OR "target" ILIKE ANY(${like}) OR "detail"::text ILIKE ANY(${like})
    ORDER BY "id"`;
  const audit: { row: AuditLog; redacted: AuditLog }[] = [];
  for (let i = 0; i < ids.length; i += 1000) {
    const rows = await db.auditLog.findMany({
      where: { id: { in: ids.slice(i, i + 1000).map((r) => r.id) } },
      orderBy: { id: "asc" },
    });
    for (const row of rows) {
      const redacted = redactAuditRow(row, phone, emails);
      if (redacted) audit.push({ row, redacted });
    }
  }
  return { registrations, sponsorRequests, emailLog, audit };
}

/** Null when nothing is held under this phone. */
export async function exportDataSubject(phone: string) {
  const { registrations, sponsorRequests, emailLog, audit } = await findSubject(prisma, phone);
  if (registrations.length + sponsorRequests.length + audit.length === 0) return null;
  const auditReferences = audit.map((a) => a.row);

  return {
    exportedAt: new Date().toISOString(),
    subject: { phone },
    counts: {
      registrations: registrations.length,
      sponsorRequests: sponsorRequests.length,
      emailLog: emailLog.length,
      auditReferences: auditReferences.length,
    },
    registrations: registrations.map((r) => serialisable(r as unknown as Record<string, unknown>)),
    sponsorRequests,
    emailLog,
    auditReferences: auditReferences.map((a) => serialisable(a as unknown as Record<string, unknown>)),
  };
}

/**
 * Write the redacted audit rows and append the chained record that vouches for
 * them. A row that did not verify beforehand is redacted but NOT vouched for:
 * an erasure must not turn earlier tampering into a clean chain.
 */
async function redactAudit(tx: Db, audit: { row: AuditLog; redacted: AuditLog }[]): Promise<void> {
  const earlier = new Map<number, string>();
  const records = await tx.auditLog.findMany({ where: { action: REDACT_ACTION }, orderBy: { id: "asc" } });
  for (const r of records) for (const [id, hash] of redactedHashes(r)) earlier.set(id, hash);

  const vouched: Record<string, string> = {};
  for (const { row, redacted } of audit) {
    if (row.chainHash) {
      const prev = await tx.auditLog.findFirst({
        where: { id: { lt: row.id } },
        orderBy: { id: "desc" },
        select: { chainHash: true },
      });
      const prevHash = prev?.chainHash ?? null;
      const current = chainHashOf(prevHash, row);
      if (current === row.chainHash || current === earlier.get(row.id)) {
        vouched[row.id] = chainHashOf(prevHash, redacted);
      }
    }
    await tx.auditLog.update({
      where: { id: row.id },
      data: {
        actor: redacted.actor,
        target: redacted.target,
        ip: redacted.ip,
        ...(redacted.detail === null ? {} : { detail: redacted.detail as Prisma.InputJsonValue }),
      },
    });
  }
  if (Object.keys(vouched).length > 0) {
    await appendChained(
      tx,
      { actorType: "system", actor: "gdpr", action: REDACT_ACTION, detail: { reason: "guest erasure", rows: vouched } },
      null,
    );
  }
}

export type EraseResult = {
  deleted: number;
  sponsorRequestsDeleted: number;
  emailLogsDeleted: number;
  blocked: string[]; // MACs blocked on the controller + recorded as blocked devices
  unifiFailed: string[]; // MACs the controller block call failed for (need manual follow-up)
  auditPseudonymised: number;
  macs: string[];
};

export async function eraseDataSubject(
  phone: string,
  blockedBy: string,
): Promise<EraseResult | null> {
  const found = await findSubject(prisma, phone);
  const rows = found.registrations;
  if (rows.length + found.sponsorRequests.length + found.audit.length === 0) return null;

  // Every distinct device the subject ever registered — canonicalised so the
  // block record matches the format used everywhere else (manual block route,
  // blocked-devices list).
  const macs = [...new Set(rows.map((r) => canonicalizeMac(r.macAddress) ?? r.macAddress.toLowerCase()))];

  // Block each MAC (not just the currently-active ones): disconnect and refuse
  // reconnection, and record it as a blocked device so an erased subject's gear
  // can't quietly rejoin. Best-effort per the controller — a failed block is
  // reported for manual follow-up and does not leave a misleading DB record.
  const blocked: string[] = [];
  const unifiFailed: string[] = [];
  for (const mac of macs) {
    try {
      await blockStation(mac);
      await prisma.blockedDevice.upsert({
        where: { mac },
        create: { mac, reason: GDPR_BLOCK_REASON, blockedBy },
        update: { reason: GDPR_BLOCK_REASON, blockedBy, blockedAt: new Date() },
      });
      blocked.push(mac);
    } catch {
      unifiFailed.push(mac);
    }
  }

  // Looked up again under the audit lock, so nothing written meanwhile is missed.
  const counts = await prisma.$transaction(
    async (tx) => {
      await lockAuditChain(tx);
      const now = await findSubject(tx, phone);
      const { count: deleted } = await tx.guestRegistration.deleteMany({ where: { phone } });
      const { count: sponsorRequestsDeleted } = await tx.sponsorRequest.deleteMany({ where: { phone } });
      const { count: emailLogsDeleted } = await tx.emailLog.deleteMany({
        where: { id: { in: now.emailLog.map((e) => e.id) } },
      });
      await redactAudit(tx, now.audit);
      return { deleted, sponsorRequestsDeleted, emailLogsDeleted, auditPseudonymised: now.audit.length };
    },
    { timeout: 120_000, maxWait: 15_000 },
  );

  return { ...counts, blocked, unifiFailed, macs };
}
