import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { remainingAccessMin } from "./sponsorAccess.ts";

const now = 1_700_000_000_000;
const reg = (minAgo: number, durationMin: number) => ({
  authorizedAt: new Date(now - minAgo * 60_000),
  durationMin,
});

describe("remainingAccessMin", () => {
  it("is what is left of the longest-running registration, not a fresh plan", () => {
    assert.equal(remainingAccessMin([reg(45, 60), reg(50, 60)], now), 15);
  });
  it("keeps never-expiring access never-expiring", () => {
    assert.equal(remainingAccessMin([reg(45, 60), reg(5, 0)], now), 0);
  });
  it("is null with nothing active, or less than a minute left (0 would mean forever)", () => {
    assert.equal(remainingAccessMin([], now), null);
    assert.equal(remainingAccessMin([reg(59.5, 60)], now), null);
  });
});
