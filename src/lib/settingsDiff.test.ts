import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { changedSettings, onlySent } from "./settingsDiff.ts";

describe("settings saves", () => {
  it("sends only what this page changed", () => {
    const saved = { brandName: "A", alertsEnabled: true, smtpPort: 587 };
    assert.deepEqual(changedSettings(saved, { ...saved, brandName: "B" }), { brandName: "B" });
    assert.deepEqual(changedSettings(saved, { ...saved }), {});
    assert.deepEqual(changedSettings(saved, { ...saved, alertsEnabled: false }), { alertsEnabled: false });
  });

  it("two pages saving different fields keep each other's change", () => {
    const stored = { a: 1, b: 1 };
    const page1 = changedSettings(stored, { a: 2, b: 1 });
    const page2 = changedSettings(stored, { a: 1, b: 2 });
    assert.deepEqual({ ...stored, ...page1, ...page2 }, { a: 2, b: 2 });
  });

  it("the server ignores fallbacks for fields that were not sent", () => {
    assert.deepEqual(onlySent({ sponsorRequired: false, smtpPort: 25 }, { smtpPort: 25 }), { smtpPort: 25 });
    assert.deepEqual(onlySent({ sponsorRequired: false }, { sponsorRequired: false }), { sponsorRequired: false });
  });
});
