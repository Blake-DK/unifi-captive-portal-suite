import { getSettingsRow } from "./settingsRow";

/**
 * The client address for rate limits, the admin allowlist and the audit log.
 * Normally the one scripts/peer-address.cjs derived from the connection.
 *
 * Exception: "external" proxy mode without TRUSTED_PROXIES. We can't tell the
 * operator's proxy from any other client then, and ignoring the header would
 * make every guest look like the proxy (shared rate limits, admin allowlist
 * lockout) — so it is still believed, with a warning until it is configured.
 */
let externalProxy = false;
let refreshedAt = 0;
const warned = new Set<string>();

/** Load the proxy mode; awaited at boot, then kept fresh in the background. */
export async function refreshProxyMode(): Promise<void> {
  refreshedAt = Date.now();
  try {
    externalProxy = (await getSettingsRow())?.reverseProxyMode === "external";
  } catch {
    // DB unavailable: keep the last known mode.
  }
}

function warnOnce(key: string, message: string): void {
  if (warned.has(key) || warned.size >= 20) return;
  warned.add(key);
  console.warn(message);
}

export function clientAddress(h: { get(name: string): string | null }): string | undefined {
  const forwarded =
    h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip") || undefined;
  const resolved = h.get("x-portal-client-ip");
  // `next dev` runs without the preload.
  if (!resolved) return forwarded;

  if (h.get("x-portal-untrusted-forward") === "1") {
    if (Date.now() - refreshedAt > 15_000) void refreshProxyMode();
    if (externalProxy && !process.env.TRUSTED_PROXIES?.trim()) {
      warnOnce(
        "external",
        `[client-ip] believing X-Forwarded-For from ${resolved} because the proxy mode is "external", but anyone who reaches the portal directly can forge it. Set TRUSTED_PROXIES in .env to your proxy's address.`,
      );
      return forwarded ?? resolved;
    }
    warnOnce(
      resolved,
      `[client-ip] ignoring X-Forwarded-For from ${resolved}: not a trusted proxy. If this is your reverse proxy, add it to TRUSTED_PROXIES in .env.`,
    );
  }
  return resolved;
}
