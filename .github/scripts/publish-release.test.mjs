import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { publishRelease } from "./publish-release.mjs";

function fixture(t, options = {}) {
  const cwd = mkdtempSync(path.join(os.tmpdir(), "release-test-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const zip = path.join(cwd, "apps/extension/zip");
  mkdirSync(zip, { recursive: true });
  for (const name of ["walletchan-v9.9.9.zip", "walletchan-firefox-v9.9.9.zip"]) {
    writeFileSync(path.join(zip, name), `fixture bytes for ${name}`);
  }
  const notes = path.join(cwd, "notes.md");
  writeFileSync(notes, "Test release");
  const calls = [], assets = new Map();
  let tagReads = 0;
  let release = options.existing ? { tag_name: "v9.9.9", ...options.existing } : null;
  if (options.extraAsset) assets.set("unexpected.zip", Buffer.from("unexpected"));
  const run = (command, args) => {
    calls.push([command, ...args]);
    if (command === "git") return "abc123\n";
    assert.equal(command, "gh");
    if (args[0] === "api") {
      if (args[1].includes("/commits/")) {
        tagReads++;
        return JSON.stringify({ sha: options.wrongTag || (options.movedTag && tagReads > 1) ? "wrong" : "abc123" });
      }
      if (options.apiFailure) throw Object.assign(new Error("Forbidden"), { stdout: '{"status":403}' });
      const metadata = release && { ...release, assets: [...assets.keys()].map(name => ({ name })) };
      if (args[1].endsWith("/releases?per_page=100")) {
        assert.ok(args.includes("--paginate") && args.includes("--slurp"));
        // Keep the matching draft on a later page, after unrelated releases.
        return JSON.stringify([[{ tag_name: "v1.0.0", draft: false }], metadata ? [metadata] : [], options.duplicateDraft && metadata ? [metadata] : []]);
      }
      if (!release || release.draft) throw Object.assign(new Error("Not Found"), { stdout: '{"status":404}' });
      return JSON.stringify(metadata);
    }
    assert.equal(args[0], "release");
    switch (args[1]) {
      case "create":
        assert.ok(args.includes("--draft"));
        release = { tag_name: "v9.9.9", draft: true };
        break;
      case "upload":
        assert.equal(release.draft, true);
        for (const filename of args.slice(3, args.indexOf("--clobber"))) {
          assets.set(path.basename(filename), readFileSync(filename));
        }
        break;
      case "download": {
        const directory = args[args.indexOf("--dir") + 1];
        for (const [name, bytes] of assets) writeFileSync(path.join(directory, name), options.corrupt ? "tampered" : bytes);
        break;
      }
      case "edit":
        if (args.includes("--draft=false")) release = { ...release, draft: false, immutable: !options.mutable };
        break;
      case "verify":
      case "verify-asset":
        assert.equal(release.immutable, true);
        break;
      default: throw new Error(`Unexpected gh command: ${args}`);
    }
    return "";
  };
  return {
    calls, zip, assets,
    publish: () => publishRelease({ tag: "v9.9.9", repository: "walletchan/walletchan", notes, cwd, run }),
  };
}

for (const existing of [undefined, { draft: true }]) {
  test(`verifies uploaded bytes before publishing ${existing ? "an existing" : "a new"} draft`, t => {
    const f = fixture(t, { existing });
    f.publish();
    const publishing = f.calls.findIndex(c => c.includes("--draft=false"));
    assert.ok(f.calls.findIndex(c => c.includes("download")) < publishing);
    assert.equal(f.calls.filter(c => c.includes("create")).length, existing ? 0 : 1);
    assert.ok(f.calls.some(c => c.includes("--paginate") && c.includes("--slurp")));
    assert.ok(f.calls.findIndex(c => c.includes("verify")) > publishing);
    assert.equal(f.calls.filter(c => c.includes("verify-asset")).length, 3);
    assert.match(f.assets.get("SHA256SUMS").toString(), /^[a-f0-9]{64}  walletchan-v9\.9\.9\.zip\n[a-f0-9]{64}  walletchan-firefox-v9\.9\.9\.zip\n$/);
  });
}

for (const [name, options, message] of [
  ["published release", { existing: { draft: false } }, /already published/],
  ["wrong source tag", { wrongTag: true }, /differs from built source/],
  ["tag moved during upload", { movedTag: true }, /differs from built source/],
  ["API failure", { apiFailure: true }, /Forbidden/],
  ["ambiguous drafts", { existing: { draft: true }, duplicateDraft: true }, /Multiple releases/],
  ["tampered upload", { corrupt: true }, /differs from local build/],
  ["unexpected draft asset", { existing: { draft: true }, extraAsset: true }, /exactly/],
]) {
  test(`${name} never publishes or deletes a release`, t => {
    const f = fixture(t, options);
    assert.throws(f.publish, message);
    assert.equal(f.calls.some(c => c.includes("--draft=false") || c.includes("delete")), false);
  });
}

test("missing Firefox ZIP fails before creating a draft", t => {
  const f = fixture(t);
  rmSync(path.join(f.zip, "walletchan-firefox-v9.9.9.zip"));
  assert.throws(f.publish, /ENOENT/);
  assert.equal(f.calls.some(c => c.includes("create")), false);
});

test("disabled immutability fails the post-publication check", t => {
  const f = fixture(t, { mutable: true });
  assert.throws(f.publish, /not immutable/);
  assert.equal(f.calls.some(c => c.includes("verify")), false);
});
