import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { checkLocalReputation } from "../../src/chrome/dapp/reputation/detector";
import { parseSnapshot } from "../../src/chrome/dapp/reputation/snapshot";
import { NOW, snapshots } from "./reputationFixtures";

test("local detector preserves threat, custom trust, exact directory, and unavailable behavior", () => {
  const data = snapshots();
  assert.equal(
    checkLocalReputation("blocked.example", data, NOW).status,
    "danger",
  );
  assert.equal(
    checkLocalReputation("child.blocked.example", data, NOW).status,
    "danger",
  );
  assert.equal(
    checkLocalReputation("blocked.trusted.example", data, NOW).status,
    "danger",
  );
  assert.equal(
    checkLocalReputation("unlswap.org", data, NOW).status,
    "suspicious",
  );
  assert.deepEqual(checkLocalReputation("app.trusted.example", data, NOW), {
    status: "recognized",
    source: "walletchan",
  });
  assert.equal(
    checkLocalReputation("nottrusted.example", data, NOW).status,
    "unverified",
  );
  assert.equal(
    checkLocalReputation("www.app.example.com", data, NOW).status,
    "recognized",
  );
  assert.equal(
    checkLocalReputation("evil.app.example.com", data, NOW).status,
    "unverified",
  );
  assert.equal(
    checkLocalReputation("curated.example", data, NOW).status,
    "recognized",
  );
  assert.equal(
    checkLocalReputation("child.curated.example", data, NOW).status,
    "unverified",
  );
  assert.equal(
    checkLocalReputation("github.com", data, NOW).status,
    "unverified",
  );
  assert.equal(
    checkLocalReputation("child.curated-bad.example", data, NOW).status,
    "danger",
  );
  assert.deepEqual(checkLocalReputation("unknown.example", data, NOW), {
    status: "unverified",
    reason: "not-listed",
  });
  assert.deepEqual(checkLocalReputation("unknown.example", {}, NOW), {
    status: "unverified",
    reason: "check-unavailable",
  });
});

test("offline stale datasets retain threat warnings without renewing negative coverage", () => {
  const data = snapshots(new Date(NOW - 86_400_000).toISOString());
  assert.equal(
    checkLocalReputation("blocked.example", data, NOW).status,
    "danger",
  );
  assert.equal(
    checkLocalReputation("unlswap.org", data, NOW).status,
    "suspicious",
  );
  assert.deepEqual(checkLocalReputation("unknown.example", data, NOW), {
    status: "unverified",
    reason: "check-unavailable",
  });
});

test("snapshot codec verifies revisions, schemas, future timestamps, and bounded entries", async () => {
  const { phishing, directory } = snapshots();
  assert.ok(await parseSnapshot(phishing, "phishing", NOW));
  assert.ok(await parseSnapshot(directory, "directory", NOW));
  assert.equal(
    await parseSnapshot({ ...phishing, schemaVersion: 2 }, "phishing", NOW),
    null,
  );
  assert.equal(
    await parseSnapshot(
      { ...phishing, fetchedAt: new Date(NOW + 600_000).toISOString() },
      "phishing",
      NOW,
    ),
    null,
  );
  assert.equal(
    await parseSnapshot(
      {
        ...phishing,
        config: { ...phishing.config, blacklist: ["different.example"] },
      },
      "phishing",
      NOW,
    ),
    null,
  );
  assert.equal(
    await parseSnapshot(
      {
        ...directory,
        protocols: [{ ...directory.protocols[0], url: "javascript:alert(1)" }],
      },
      "directory",
      NOW,
    ),
    null,
  );
  assert.equal(await parseSnapshot(phishing, "directory", NOW), null);
});

test("shipped fallback assets are validated complete snapshots, available without a server", async () => {
  for (const dataset of ["phishing", "directory"] as const) {
    const raw = JSON.parse(
      await readFile(
        new URL(`../../public/reputation/${dataset}.json`, import.meta.url),
        "utf8",
      ),
    );
    assert.ok(await parseSnapshot(raw, dataset));
    if (dataset === "phishing")
      assert.ok(raw.config.blacklist.length > 100_000);
    else assert.ok(raw.protocols.length > 1000);
  }
});
