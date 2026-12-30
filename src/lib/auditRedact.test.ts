import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { redactAuditRow } from "./auditRedact.ts";

const base = {
  createdAt: new Date(0),
  actorType: "admin",
  actor: "alice",
  action: "x",
  target: null as string | null,
  detail: null as unknown,
  ip: "10.0.0.9" as string | null,
  outcome: "success",
};

describe("redactAuditRow", () => {
  it("scrubs the guest's own action, including IP and device label", () => {
    const r = redactAuditRow(
      { ...base, actorType: "guest", actor: "5551234", target: "aa:bb", detail: { label: "Eve's phone" } },
      "5551234",
      [],
    );
    assert.equal(r?.actor, "erased");
    assert.equal(r?.ip, null);
    assert.equal(r?.target, "aa:bb");
    assert.deepEqual(r?.detail, { label: "erased" });
  });

  it("finds the phone and email inside targets and nested detail, and keeps the admin's identity", () => {
    const r = redactAuditRow(
      { ...base, target: "/api/admin/users/5551234/erase", detail: { a: [{ phone: "5551234" }], to: "Eve@X.com" } },
      "5551234",
      ["eve@x.com"],
    );
    assert.equal(r?.target, "/api/admin/users/erased/erase");
    assert.deepEqual(r?.detail, { a: [{ phone: "erased" }], to: "erased" });
    assert.equal(r?.actor, "alice");
    assert.equal(r?.ip, "10.0.0.9");
  });

  it("ignores rows about someone else", () => {
    assert.equal(redactAuditRow({ ...base, target: "95551234", detail: { n: 5551234 } }, "5551234", []), null);
  });
});
