import type { Prisma } from "@prisma/client";
import { prisma } from "./prisma";

export type RetentionStats = {
  ranAt: string;
  durationMs: number;
  scannedRegistrations: number;
  anonymized: number;
  purgedAuditLogs: number;
  purgedEmailLogs: number;
  purgedSponsorRequests: number;
};

/** Rows anonymized per run; rows looked at per query. */
const BATCH_LIMIT = 500;
const PAGE_SIZE = 1000;

let inFlight: Promise<RetentionStats> | null = null;

/**
 * Applies the data-retention policy: anonymizes guest registrations whose
 * location (or, for rows without one, the global default) says "anonymize"
 * once they are N days past expiry/revocation, and prunes AuditLog rows
 * older than the global audit window. Active and never-expiring rows are
 * never touched. Bounded per run; the hourly scheduler catches up.
 *
 * Concurrent callers (scheduler tick + manual "Run now") share one run.
 */
export function runRetention(): Promise<RetentionStats> {
  if (inFlight) return inFlight;
  inFlight = doRun().finally(() => {
    inFlight = null;
  });
  return inFlight;
}

async function doRun(): Promise<RetentionStats> {
  const startedAt = Date.now();
  const settings = await prisma.systemSettings.findUnique({ where: { id: "config" } });
  const locations = await prisma.location.findMany({
    select: { id: true, retentionMode: true, retentionDays: true },
  });
  const policyByLocation = new Map(locations.map((l) => [l.id, l]));
  const defaultPolicy = {
    retentionMode: settings?.defaultRetentionMode ?? "forever",
    retentionDays: settings?.defaultRetentionDays ?? 0,
  };

  const now = Date.now();
  const anonymizing = locations.filter((l) => l.retentionMode === "anonymize").map((l) => l.id);
  const defaultAnonymizes = defaultPolicy.retentionMode === "anonymize";

  // Due-ness (revokedAt, or authorizedAt + durationMin) is computed in JS —
  // same semantics as isRegistrationActive() — since Postgres can't use an
  // index on that expression without a generated column. Paged until enough DUE
  // rows are found: a fixed "oldest 500" would fill up with rows that are not
  // due yet and never get past them.
  const toAnonymize: { id: number }[] = [];
  let scanned = 0;
  let cursor = 0;
  while (toAnonymize.length < BATCH_LIMIT && (defaultAnonymizes || anonymizing.length > 0)) {
    const page = await prisma.guestRegistration.findMany({
      where: {
        id: { gt: cursor },
        anonymizedAt: null,
        AND: [
          { OR: [{ revokedAt: { not: null } }, { durationMin: { gt: 0 } }] },
          { OR: [{ locationId: { in: anonymizing } }, ...(defaultAnonymizes ? [{ locationId: null }] : [])] },
        ],
      },
      select: { id: true, locationId: true, revokedAt: true, authorizedAt: true, durationMin: true },
      orderBy: { id: "asc" },
      take: PAGE_SIZE,
    });
    if (page.length === 0) break;
    scanned += page.length;
    cursor = page[page.length - 1].id;
    for (const r of page) {
      if (toAnonymize.length >= BATCH_LIMIT) break;
      const dueAt = r.revokedAt?.getTime() ?? r.authorizedAt.getTime() + r.durationMin * 60_000;
      if (dueAt > now) continue; // still active
      const policy = r.locationId != null ? policyByLocation.get(r.locationId) : defaultPolicy;
      if (policy && now - dueAt >= policy.retentionDays * 86_400_000) toAnonymize.push(r);
    }
  }

  if (toAnonymize.length > 0) {
    await prisma.$transaction(
      toAnonymize.map((r) =>
        prisma.guestRegistration.update({
          where: { id: r.id },
          data: {
            firstName: "Anonymized",
            lastName: "",
            email: null,
            cpf: null,
            ipAddress: null,
            userAgent: null,
            label: null,
            locationName: null,
            building: null,
            roomNumber: null,
            baseLocation: null,
            // Non-reversible placeholder; also removes the row from the
            // phone-keyed users directory and self-service login.
            phone: `anon-${r.id}`,
            anonymizedAt: new Date(),
          },
        }),
      ),
    );
  }

  // Rows anonymized before building/room were included.
  await prisma.guestRegistration.updateMany({
    where: {
      anonymizedAt: { not: null },
      OR: [{ building: { not: null } }, { roomNumber: { not: null } }, { baseLocation: { not: null } }],
    },
    data: { building: null, roomNumber: null, baseLocation: null },
  });

  // Sponsor requests repeat the guest's details: an approved one goes with its
  // registration, the rest (denied, expired) follow the default policy.
  const { count: withRegistration } = await prisma.sponsorRequest.deleteMany({
    where: { registrationId: { in: toAnonymize.map((r) => r.id) } },
  });
  let purgedSponsorRequests = withRegistration;
  if (defaultAnonymizes) {
    const { count } = await prisma.sponsorRequest.deleteMany({
      where: {
        registrationId: null,
        expiresAt: { lt: new Date(now - defaultPolicy.retentionDays * 86_400_000) },
      },
    });
    purgedSponsorRequests += count;
  }

  let purgedAuditLogs = 0;
  let purgedEmailLogs = 0;
  const auditDays = settings?.auditRetentionDays ?? 0;
  if (auditDays > 0) {
    const cutoff = new Date(now - auditDays * 86_400_000);
    const res = await prisma.auditLog.deleteMany({ where: { createdAt: { lt: cutoff } } });
    purgedAuditLogs = res.count;
    // EmailLog rides the same knob — it carries guest addresses, so it gets
    // the same lifetime as the audit trail.
    const mails = await prisma.emailLog.deleteMany({ where: { createdAt: { lt: cutoff } } });
    purgedEmailLogs = mails.count;
  }

  const stats: RetentionStats = {
    ranAt: new Date().toISOString(),
    durationMs: Date.now() - startedAt,
    scannedRegistrations: scanned,
    anonymized: toAnonymize.length,
    purgedAuditLogs,
    purgedEmailLogs,
    purgedSponsorRequests,
  };

  await prisma.systemSettings
    .update({
      where: { id: "config" },
      data: {
        lastRetentionRunAt: new Date(),
        lastRetentionStats: stats as unknown as Prisma.InputJsonValue,
      },
    })
    .catch((err) => console.error("Failed to record retention stats:", err));

  return stats;
}
