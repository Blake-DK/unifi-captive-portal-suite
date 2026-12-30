import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { uploadPath } from "./uploadPath.ts";

describe("uploadPath", () => {
  it("resolves a plain file name inside the uploads directory", () => {
    assert.equal(uploadPath("1700000000_logo.png", "/app/public/uploads"), "/app/public/uploads/1700000000_logo.png");
    assert.equal(uploadPath("..logo.png", "/u"), "/u/..logo.png");
  });

  it("rejects everything that could leave the directory", () => {
    for (const bad of [
      "", ".", "..",
      "../../../proc/self/environ",
      "../../package.json",
      "/etc/passwd",
      "sub/file.png",
      "..\\..\\file",
      "logo.png\0.svg",
    ]) {
      assert.equal(uploadPath(bad, "/app/public/uploads"), null, JSON.stringify(bad));
    }
  });
});
