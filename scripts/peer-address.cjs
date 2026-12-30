"use strict";
/**
 * Preloaded into the server (`node --require`, see entrypoint.sh). Works out
 * each request's client address from the TCP connection and passes it to the
 * app as x-portal-client-ip — application code only sees headers, and
 * X-Forwarded-For can be typed in by any client.
 *
 * X-Forwarded-For is believed only from a trusted proxy:
 *  - an address or CIDR in TRUSTED_PROXIES, or
 *  - a container on one of this container's own Docker networks (the bundled
 *    Traefik). The network's gateway is NOT included: Docker can make
 *    outside clients appear to come from it.
 */
const net = require("node:net");
const os = require("node:os");
const fs = require("node:fs");
const http = require("node:http");

const HEADER_IP = "x-portal-client-ip";
const HEADER_UNTRUSTED = "x-portal-untrusted-forward";

const normalize = (ip) => String(ip || "").trim().replace(/^::ffff:(?=\d+\.)/i, "");
const family = (ip) => (net.isIP(ip) === 6 ? "ipv6" : "ipv4");

/** Default-route gateways, from /proc/net/route (little-endian hex). */
function parseGateways(text) {
  return text
    .split("\n")
    .slice(1)
    .map((l) => l.trim().split(/\s+/)[2])
    .filter((h) => /^[0-9A-Fa-f]{8}$/.test(h || "") && h !== "00000000")
    .map((h) => [6, 4, 2, 0].map((i) => parseInt(h.slice(i, i + 2), 16)).join("."));
}

/**
 * Returns isTrusted(ip). `invalid` collects unusable TRUSTED_PROXIES entries.
 * @param {{ trustedProxies?: string, interfaces?: Record<string, { cidr: string | null }[] | undefined>, gateways?: string[], invalid?: string[] }} opts
 * @returns {(ip: string) => boolean}
 */
function buildTrust({ trustedProxies = "", interfaces = {}, gateways = [], invalid = [] }) {
  const explicit = new net.BlockList();
  const local = new net.BlockList();
  const add = (list, entry) => {
    const [ip, bits] = entry.split("/");
    if (!net.isIP(ip)) return false;
    const max = net.isIP(ip) === 6 ? 128 : 32;
    const n = bits === undefined ? max : /^\d+$/.test(bits) ? Number(bits) : -1;
    if (n < 0 || n > max) return false;
    list.addSubnet(ip, n, family(ip));
    return true;
  };
  for (const e of trustedProxies.split(/[\s,]+/).filter(Boolean)) {
    if (!add(explicit, e)) invalid.push(e);
  }
  for (const addrs of Object.values(interfaces)) {
    for (const a of addrs || []) if (a.cidr) add(local, a.cidr);
  }
  return (ip) =>
    net.isIP(ip) !== 0 &&
    (explicit.check(ip, family(ip)) ||
      (local.check(ip, family(ip)) && !gateways.includes(ip)));
}

/**
 * The client address: the connection's own, unless that is a trusted proxy.
 * Then the forwarded list is read from the right (each proxy appends the
 * address it saw) up to the first hop that is not itself a trusted proxy.
 */
function resolveClient(peer, forwardedFor, isTrusted) {
  const from = normalize(peer);
  const hops = String(forwardedFor || "").split(",").map(normalize).filter(Boolean);
  if (hops.length === 0) return { ip: from, untrusted: false };
  if (!isTrusted(from)) return { ip: from, untrusted: true };
  let ip = from;
  for (let i = hops.length - 1; i >= 0; i--) {
    if (net.isIP(hops[i]) === 0) break;
    ip = hops[i];
    if (!isTrusted(ip)) break;
  }
  return { ip, untrusted: false };
}

function install() {
  let gateways = [];
  try {
    gateways = parseGateways(fs.readFileSync("/proc/net/route", "utf8"));
  } catch {
    // Not Linux: no Docker gateway to exclude.
  }
  const invalid = [];
  const isTrusted = buildTrust({
    trustedProxies: process.env.TRUSTED_PROXIES || "",
    interfaces: os.networkInterfaces(),
    gateways,
    invalid,
  });
  if (invalid.length) console.warn(`[client-ip] ignoring invalid TRUSTED_PROXIES entries: ${invalid.join(", ")}`);

  const stamp = (req) => {
    const h = req.headers;
    // Never let a client supply these itself.
    delete h[HEADER_IP];
    delete h[HEADER_UNTRUSTED];
    const { ip, untrusted } = resolveClient(req.socket.remoteAddress, h["x-forwarded-for"], isTrusted);
    h[HEADER_IP] = ip;
    if (untrusted) h[HEADER_UNTRUSTED] = "1";
  };
  const emit = http.Server.prototype.emit;
  http.Server.prototype.emit = function (event, ...args) {
    if (event === "request" || event === "upgrade") stamp(args[0]);
    return emit.call(this, event, ...args);
  };
}

module.exports = { parseGateways, buildTrust, resolveClient, install };
// Only when preloaded — not when a test imports the functions.
if (module.parent && module.parent.id === "internal/preload") {
  install();
}
