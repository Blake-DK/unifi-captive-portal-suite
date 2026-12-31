import { prisma } from "./prisma";
import { SETUP_ADMIN_SUB, type AdminSession } from "./auth";

/** Admin accounts that can sign in right now — an expired one cannot. */
export function activeAdminCount(): Promise<number> {
  return prisma.adminUser.count({
    where: { role: "admin", OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
  });
}

/**
 * True if `target` is the only admin account without an expiry date. Removing,
 * demoting or expiring it would leave nobody (or only accounts that will stop
 * working on their own), so all three are refused.
 */
export async function isLastPermanentAdmin(target: {
  id: number;
  role: string;
  expiresAt: Date | null;
}): Promise<boolean> {
  if (target.role !== "admin" || target.expiresAt !== null) return false;
  const others = await prisma.adminUser.count({
    where: { role: "admin", expiresAt: null, id: { not: target.id } },
  });
  return others === 0;
}

/**
 * A validly signed session checked against the account as it is NOW: null when
 * the account was deleted, has expired or changed its password since, and with
 * the current role otherwise. The cookie alone stays valid for 12 hours.
 */
export async function liveAdminSession(session: AdminSession): Promise<AdminSession | null> {
  if (session.sub === SETUP_ADMIN_SUB) return (await activeAdminCount()) === 0 ? session : null;
  const user = await prisma.adminUser.findUnique({
    where: { username: session.sub },
    select: { role: true, expiresAt: true, sessionsValidFrom: true },
  });
  if (!user) return null;
  if (user.expiresAt && user.expiresAt <= new Date()) return null;
  if (user.sessionsValidFrom && session.issuedAt < user.sessionsValidFrom.getTime()) return null;
  return { ...session, role: user.role === "admin" || user.role === "operator" ? user.role : "monitor" };
}
