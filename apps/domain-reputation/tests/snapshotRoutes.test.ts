import assert from "node:assert/strict";
import test from "node:test";
import { gunzipSync } from "node:zlib";
import { createApp } from "../src/app.js";
import { SnapshotDetector, snapshotFromConfig } from "../src/detector.js";
import type { SnapshotManager } from "../src/snapshotManager.js";

const config = {
  version: 2,
  tolerance: 1,
  whitelist: [],
  blacklist: ["bad.example"],
  fuzzylist: [],
};
const fetchedAt = "2026-11-30T00:00:00.000Z";
const detector = new SnapshotDetector(
  snapshotFromConfig(config, "https://source.example/config.json", fetchedAt),
);
const directory = {
  snapshot: {
    schemaVersion: 1 as const,
    fetchedAt,
    protocols: [
      {
        hostname: "app.example.com",
        name: "Example",
        url: "https://app.example.com/",
      },
    ],
    curatedDomains: { whitelist: ["example.com"], blacklist: ["bad.example"] },
  },
};
const token = "a".repeat(32);
const manager = { detector } as SnapshotManager;

test("public versioned downloads expose only shared data and support gzip, CORS, and validators", async () => {
  const app = createApp(manager, token, directory);
  for (const dataset of ["phishing", "directory"]) {
    const path = `/v1/snapshots/${dataset}`;
    const response = await app.request(path);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("access-control-allow-origin"), "*");
    assert.equal(response.headers.get("vary"), "Accept-Encoding");
    const payload = await response.json();
    assert.equal(payload.schemaVersion, 1);
    assert.equal(payload.dataset, dataset);
    assert.equal(payload.fetchedAt, fetchedAt);
    assert.equal(
      payload.refreshAfterSeconds,
      dataset === "phishing" ? 300 : 43200,
    );
    assert.match(payload.revision, /^[a-f0-9]{64}$/);
    assert.equal(JSON.stringify(payload).includes(token), false);
    if (dataset === "phishing") {
      assert.deepEqual(payload.config, config);
      assert.ok(
        payload.customAllowlist.some(
          (entry: { hostname: string }) => entry.hostname === "walletchan.com",
        ),
      );
    } else assert.deepEqual(payload.protocols, directory.snapshot.protocols);
    const etag = response.headers.get("etag")!;
    const head = await app.request(path, { method: "HEAD" });
    assert.equal(head.status, 200);
    assert.equal(head.headers.get("etag"), etag);
    assert.equal(await head.text(), "");
    const unchanged = await app.request(path, {
      headers: { "if-none-match": `"other", ${etag}` },
    });
    assert.equal(unchanged.status, 304);
    assert.equal(await unchanged.text(), "");
    const compressed = await app.request(path, {
      headers: { "accept-encoding": "br, gzip" },
    });
    assert.equal(compressed.headers.get("content-encoding"), "gzip");
    assert.deepEqual(
      JSON.parse(
        gunzipSync(Buffer.from(await compressed.arrayBuffer())).toString(),
      ),
      payload,
    );
    const plain = await app.request(path, {
      headers: { "accept-encoding": "gzip;q=0, *;q=1" },
    });
    assert.equal(plain.headers.get("content-encoding"), null);
    const preflight = await app.request(path, { method: "OPTIONS" });
    assert.equal(preflight.status, 204);
    assert.equal(
      preflight.headers.get("access-control-allow-headers"),
      "If-None-Match",
    );
    assert.equal(
      (await app.request(`${path}?hostname=private.example`)).status,
      400,
    );
  }
});

test("missing directory cannot break legacy lookups, authentication, or readiness", async () => {
  const app = createApp(manager, token);
  const missing = await app.request("/v1/snapshots/directory");
  assert.equal(missing.status, 503);
  assert.equal(missing.headers.get("cache-control"), "no-store");
  assert.equal((await app.request("/readyz")).status, 200);
  assert.equal(
    (await app.request("/v1/domain/check", { method: "POST" })).status,
    401,
  );
  const legacy = await app.request("/v1/domain/check", {
    method: "POST",
    headers: { authorization: `Bearer ${token}` },
    body: JSON.stringify({ hostname: "bad.example" }),
  });
  assert.equal(legacy.status, 200);
  assert.deepEqual(await legacy.json(), detector.check("bad.example"));
  assert.equal(legacy.headers.get("cache-control"), "no-store");
  const empty = createApp(
    { detector: null } as SnapshotManager,
    token,
    directory,
  );
  assert.equal((await empty.request("/v1/snapshots/phishing")).status, 503);
  assert.equal((await empty.request("/v1/snapshots/directory")).status, 200);
});

test("freshness changes invalidate ETags while data revisions stay content based", async () => {
  const holder = { ...directory };
  const app = createApp(manager, token, holder);
  const first = await app.request("/v1/snapshots/directory");
  const revision = (await first.json()).revision;
  holder.snapshot = {
    ...holder.snapshot,
    fetchedAt: "2026-11-30T12:00:00.000Z",
  };
  const refreshed = await app.request("/v1/snapshots/directory", {
    headers: { "if-none-match": first.headers.get("etag")! },
  });
  assert.equal(refreshed.status, 200);
  assert.equal((await refreshed.json()).revision, revision);
});
