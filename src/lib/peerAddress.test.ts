import { describe, it } from "node:test";
import assert from "node:assert/strict";
import peer from "../../scripts/peer-address.cjs";

const { buildTrust, parseGateways, resolveClient } = peer;
const interfaces = { eth0: [{ cidr: "172.20.0.5/16" }] };
const trust = (trustedProxies = "") =>
  buildTrust({ trustedProxies, interfaces, gateways: ["172.20.0.1"] });

describe("resolveClient", () => {
  it("ignores a forged header from a direct client", () => {
    assert.deepEqual(resolveClient("::ffff:10.0.0.9", "10.90.0.2", trust()), { ip: "10.0.0.9", untrusted: true });
  });
  it("believes the bundled Traefik (same Docker network)", () => {
    assert.deepEqual(resolveClient("172.20.0.7", "10.0.0.9", trust()), { ip: "10.0.0.9", untrusted: false });
  });
  it("does not believe the Docker gateway unless it is listed", () => {
    assert.equal(resolveClient("172.20.0.1", "10.90.0.2", trust()).ip, "172.20.0.1");
    assert.equal(resolveClient("172.20.0.1", "10.90.0.2", trust("172.20.0.1")).ip, "10.90.0.2");
  });
  it("skips entries a client put in front of a proxy that appends", () => {
    const t = trust("192.0.2.0/24");
    assert.equal(resolveClient("192.0.2.10", "10.90.0.2, 203.0.113.7", t).ip, "203.0.113.7");
    assert.equal(resolveClient("192.0.2.10", "9.9.9.9, 203.0.113.7, 192.0.2.11", t).ip, "203.0.113.7");
  });
  it("uses the connection when there is no usable header", () => {
    assert.deepEqual(resolveClient("10.0.0.9", undefined, trust()), { ip: "10.0.0.9", untrusted: false });
    assert.equal(resolveClient("172.20.0.7", "junk", trust()).ip, "172.20.0.7");
  });
});

describe("buildTrust / parseGateways", () => {
  it("reports unusable entries instead of trusting everything", () => {
    const invalid: string[] = [];
    const t = buildTrust({ trustedProxies: "nginx 10.0.0.0/99 10.1.1.1/x 10.2.2.2", invalid });
    assert.deepEqual(invalid, ["nginx", "10.0.0.0/99", "10.1.1.1/x"]);
    assert.equal(t("10.2.2.2"), true);
    assert.equal(t("10.1.1.1"), false);
  });
  it("reads the default gateway", () => {
    const text = "Iface\tDestination\tGateway\neth0\t00000000\t010014AC\t0003\neth0\t000014AC\t00000000\t0001\n";
    assert.deepEqual(parseGateways(text), ["172.20.0.1"]);
  });
});
