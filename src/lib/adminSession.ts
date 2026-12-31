import { cache } from "react";
import { cookies } from "next/headers";
import { ADMIN_COOKIE, SENTINEL_SUBS, verifyAdminSession, type AdminSession } from "./auth";
import { prisma } from "./prisma";
import { liveAdminSession } from "./adminAccounts";

/** Session for server components (pages/layouts), with the account's current
 * role; proxy.ts already gates access. Looked up once per render. */
export const getAdminSession = cache(async (): Promise<AdminSession | null> => {
  const session = await verifyAdminSession((await cookies()).get(ADMIN_COOKIE)?.value);
  return session && liveAdminSession(session);
});

/** Whether this session's account holds the per-guest traffic-data grant. */
export async function sessionCanViewTraffic(session: AdminSession | null): Promise<boolean> {
  if (!session || SENTINEL_SUBS.includes(session.sub)) return false;
  const user = await prisma.adminUser.findUnique({
    where: { username: session.sub },
    select: { canViewTraffic: true },
  });
  return user?.canViewTraffic === true;
}
