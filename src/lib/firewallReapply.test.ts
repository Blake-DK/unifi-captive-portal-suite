import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { reapplyConflicts } from "./firewallReapply.ts";

const allow = (n: string, chain?: string) => ({ name: `Portal: ${n}`, allow: true, chain });
const block = (n: string, chain?: string) => ({ name: `Portal: ${n}`, allow: false, chain });
const live = (n: string, index: number, chain?: string, enabled = true) => ({ name: n, index, enabled, chain });

const plan = [allow("Allow Guest → Portal :80"), block("Block Events → Portal"), block("Isolate Guest — x")];

describe("reapplyConflicts", () => {
  it("allows a first apply and an identical re-apply", () => {
    assert.deepEqual(reapplyConflicts(plan, [live("My own rule", 10000)]), []);
    const same = plan.map((p, i) => live(p.name, 10000 + i));
    assert.deepEqual(reapplyConflicts(plan, same), []);
  });

  it("flags an old allow for a network that is no longer ticked", () => {
    assert.deepEqual(reapplyConflicts(plan, [live("Portal: Allow Events → Portal :80", 10000)]), [
      "Portal: Allow Events → Portal :80",
    ]);
  });

  it("flags a block that a new allow would land underneath", () => {
    assert.deepEqual(reapplyConflicts(plan, [live("Portal: Isolate Guest — x", 10000)]), ["Portal: Isolate Guest — x"]);
  });

  it("flags an existing pair already in the wrong order", () => {
    const wrong = [live("Portal: Isolate Guest — x", 10000), live("Portal: Allow Guest → Portal :80", 10001)];
    assert.deepEqual(reapplyConflicts(plan, wrong), ["Portal: Isolate Guest — x"]);
  });

  it("continues after an apply that stopped halfway", () => {
    assert.deepEqual(reapplyConflicts(plan, [live("Portal: Allow Guest → Portal :80", 10000)]), []);
  });

  it("keeps classic rulesets apart and ignores disabled rules", () => {
    const p = [allow("Allow Corp → Portal :80", "LAN_IN"), block("Block Guest → Portal", "GUEST_IN")];
    assert.deepEqual(reapplyConflicts(p, [live("Portal: Block Guest → Portal", 2000, "GUEST_IN")]), []);
    assert.deepEqual(reapplyConflicts(p, [live("Portal: Block Old → Portal", 2000, "GUEST_IN", false)]), []);
  });

  it("leaves the PCI check's blocks alone, but not a network that is merely named PCI", () => {
    assert.deepEqual(reapplyConflicts(plan, [live("Portal: Block Corp → PCI POS", 1), live("Portal: Block PCI POS → Corp", 2)]), []);
    assert.deepEqual(reapplyConflicts(plan, [live("Portal: Block PCI Guests → Portal", 1)]), ["Portal: Block PCI Guests → Portal"]);
  });
});
