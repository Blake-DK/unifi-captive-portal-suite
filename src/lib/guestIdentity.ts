import type { Prisma } from "@prisma/client";
import { isRegistrationActive } from "./guestDevices";
import { listStations } from "./unifi";

/**
 * Checks that a registration request may act as the phone number and device
 * it names. Both arrive in the request body, so both are only claims.
 */

type Db = Pick<Prisma.TransactionClient, "guestRegistration">;

export const NAME_MISMATCH_MESSAGE =
  "This phone number is already registered under a different last name. Use the same last name as before, or ask staff for help.";
export const DEVICE_HELD_MESSAGE =
  "This device is already registered to another guest. Turn Wi-Fi off and on and try again, or ask staff for help.";

/** The phone has an account, and `lastName` is not one it was registered with. */
export async function phoneHasOtherName(db: Db, phone: string, lastName: string): Promise<boolean> {
  const known = await db.guestRegistration.findFirst({
    where: { phone, anonymizedAt: null },
    select: { id: true },
  });
  if (!known) return false;
  // Same match as the guest login (phone + last name, any case).
  const match = await db.guestRegistration.findFirst({
    where: {
      phone,
      anonymizedAt: null,
      lastName: { equals: lastName.trim(), mode: "insensitive" },
    },
    select: { id: true },
  });
  return !match;
}

/** Another phone has unexpired access on this device. */
export async function heldByAnotherGuest(db: Db, mac: string, phone: string): Promise<boolean> {
  const rows = await db.guestRegistration.findMany({
    where: { macAddress: mac, phone: { not: phone }, revokedAt: null },
    select: { revokedAt: true, authorizedAt: true, durationMin: true },
  });
  return rows.some((r) => isRegistrationActive(r));
}

/** The controller sees this device at the requester's own address. */
export async function deviceIsAtIp(mac: string, ip: string | undefined): Promise<boolean> {
  const want = ip?.replace(/^::ffff:/i, "");
  if (!want) return false;
  const stations = await listStations().catch(() => []);
  return stations.some((s) => s.mac.toLowerCase() === mac && s.ip === want);
}
