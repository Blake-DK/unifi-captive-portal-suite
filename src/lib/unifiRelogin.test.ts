import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { FRESH_SESSION_MS, afterRejection } from "./unifiRelogin.ts";

describe("afterRejection", () => {
  const old = { createdAt: 0 };
  const now = 10 * FRESH_SESSION_MS;

  it("one login serves every request that shared the dead session", () => {
    let current: { createdAt: number } | null = old;
    let logins = 0;
    for (let i = 0; i < 20; i++) {
      if (afterRejection(401, old, current, now) === "login") {
        logins++;
        current = { createdAt: now };
      }
    }
    assert.equal(logins, 1);
  });

  it("a missing permission on a fresh session does not log in again", () => {
    const fresh = { createdAt: now - 1000 };
    assert.equal(afterRejection(403, fresh, fresh, now), "give-up");
    assert.equal(afterRejection(401, fresh, fresh, now), "login");
    assert.equal(afterRejection(403, old, old, now), "login");
  });

  it("logs in when the cached session was already dropped", () => {
    assert.equal(afterRejection(401, old, null, now), "login");
  });
});
