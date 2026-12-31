import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { uploadName, uploadPath } from "./uploadPath.ts";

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

describe("uploadName", () => {
  it("keeps a readable image name and makes it unique", () => {
    assert.equal(uploadName("My Logo.PNG", 17), "17_My_Logo.png");
    assert.equal(uploadName("ünïcode.svg", 17), "17__n_code.svg");
  });

  it("never yields a path, whatever the client sends", () => {
    for (const name of ["x/../../../server.js.png", "..\\..\\a.png", "/etc/cron.d/x.png", "a\0b.png", "../.png"]) {
      const stored = uploadName(name, 17);
      assert.ok(stored && /^17_[A-Za-z0-9_-]+\.png$/.test(stored), JSON.stringify([name, stored]));
      assert.ok(uploadPath(stored, "/u"));
    }
  });

  it("refuses anything that is not an image", () => {
    for (const name of ["server.js", "x/../../server.js", "page.html", "png", ""]) assert.equal(uploadName(name), null, name);
  });
});
