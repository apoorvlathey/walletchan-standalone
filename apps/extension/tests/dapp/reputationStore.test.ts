import assert from "node:assert/strict";
import test from "node:test";
import { ReputationStore } from "../../src/chrome/dapp/reputation/store";
import {
  DATASETS,
  REFRESH_MS,
  type CacheRecord,
  type Dataset,
} from "../../src/chrome/dapp/reputation/snapshot";
import { NOW, snapshots } from "./reputationFixtures";

function setup() {
  let now = NOW;
  const bundled = snapshots();
  const cache = new Map<Dataset, unknown>();
  const downloads: { dataset: Dataset; etag: string | null }[] = [];
  let failure = false;
  const dependencies = {
    read: async (dataset: Dataset) => cache.get(dataset),
    write: async (dataset: Dataset, value: CacheRecord) => {
      cache.set(dataset, value);
    },
    bundled: async (dataset: Dataset) => bundled[dataset],
    download: async (dataset: Dataset, etag: string | null) => {
      downloads.push({ dataset, etag });
      if (failure) throw new Error("offline");
      return {
        status: 200,
        text: JSON.stringify(bundled[dataset]),
        etag: 'W/"fixture"',
      };
    },
    now: () => now,
  };
  return {
    dependencies,
    cache,
    downloads,
    bundled,
    now: (value: number) => {
      now = value;
    },
    fail: () => {
      failure = true;
    },
  };
}

test("existing installs without any cache get immediate bundled coverage with zero remote lookups", async () => {
  const h = setup();
  const store = new ReputationStore(h.dependencies);
  const results = await Promise.all(
    Array.from({ length: 10 }, () => store.snapshots()),
  );
  assert.deepEqual(results[0], h.bundled);
  assert.equal(h.downloads.length, 0);
  assert.equal(h.cache.size, 0);
});

test("12h directory and 5m phishing intervals survive worker restarts", async () => {
  const h = setup();
  const first = new ReputationStore(h.dependencies);
  await first.refresh();
  assert.equal(h.downloads.length, 2);
  const restarted = new ReputationStore(h.dependencies);
  await restarted.refresh();
  assert.equal(h.downloads.length, 2);
  h.now(NOW + REFRESH_MS.phishing);
  await restarted.refresh();
  assert.deepEqual(
    h.downloads.map((call) => call.dataset),
    ["phishing", "directory", "phishing"],
  );
  assert.equal(h.downloads[2].etag, 'W/"fixture"');
  h.now(NOW + REFRESH_MS.directory);
  await restarted.refresh();
  assert.equal(
    h.downloads.filter((call) => call.dataset === "directory").length,
    2,
  );
});

test("refresh is single-flight and connections never wait for an in-flight download", async () => {
  const h = setup();
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  const store = new ReputationStore({
    ...h.dependencies,
    download: async (...args) => {
      await pending;
      return h.dependencies.download(...args);
    },
  });
  await store.initialize();
  const refresh = store.refresh();
  assert.equal(refresh, store.refresh());
  assert.deepEqual(await store.snapshots(), h.bundled);
  release();
  await refresh;
  assert.equal(h.downloads.length, 2);
});

test("corrupt/unknown cache schemas and read/write failures cannot brick an existing install", async () => {
  const h = setup();
  h.cache.set("phishing", { schemaVersion: 99, unrelated: "old data" });
  h.cache.set("directory", {
    snapshot: { ...h.bundled.directory, revision: "bad" },
  });
  const store = new ReputationStore({
    ...h.dependencies,
    write: async () => {
      throw new Error("quota");
    },
  });
  assert.deepEqual(await store.snapshots(), h.bundled);
  await store.refresh();
  assert.deepEqual(await store.snapshots(), h.bundled);
  const storageDenied = new ReputationStore({
    ...h.dependencies,
    read: async () => {
      throw new Error("denied");
    },
  });
  assert.deepEqual(await storageDenied.snapshots(), h.bundled);
});

test("offline refresh retains timestamps and backs off across worker restarts", async () => {
  const h = setup();
  h.fail();
  const store = new ReputationStore(h.dependencies);
  await store.refresh();
  assert.equal(h.downloads.length, 2);
  const restarted = new ReputationStore(h.dependencies);
  await restarted.refresh();
  assert.equal(h.downloads.length, 2);
  assert.deepEqual(await restarted.snapshots(), h.bundled);
  h.now(NOW + 300_000);
  await restarted.refresh();
  assert.equal(h.downloads.length, 4);
  for (const dataset of DATASETS)
    assert.equal(
      (h.cache.get(dataset) as CacheRecord).snapshot.fetchedAt,
      h.bundled[dataset].fetchedAt,
    );
});

test("304 preserves source freshness; malformed and rollback updates retain last good data", async () => {
  const h = setup();
  let response = { status: 304, text: "", etag: null as string | null };
  const previous = snapshots(new Date(NOW - 3_600_000).toISOString());
  for (const dataset of DATASETS)
    h.cache.set(dataset, {
      snapshot: previous[dataset],
      etag: 'W/"old"',
      checkedAt: 0,
      attemptedAt: 0,
    });
  const store = new ReputationStore({
    ...h.dependencies,
    bundled: async () => {
      throw new Error("no bundled asset");
    },
    download: async () => response,
  });
  await store.refresh();
  assert.deepEqual(await store.snapshots(), previous);
  h.now(NOW + REFRESH_MS.directory);
  response = { status: 200, text: "{malformed", etag: 'W/"bad"' };
  await store.refresh();
  assert.deepEqual(await store.snapshots(), previous);
  h.now(NOW + REFRESH_MS.directory + 300_000);
  const old = snapshots(new Date(NOW - 86_400_000).toISOString());
  const rollback = new ReputationStore({
    ...h.dependencies,
    bundled: async () => {
      throw new Error("missing");
    },
    download: async (dataset) => ({
      status: 200,
      text: JSON.stringify(old[dataset]),
      etag: 'W/"rollback"',
    }),
  });
  await rollback.refresh();
  assert.deepEqual(await rollback.snapshots(), previous);
});

test("newer bundled data supersedes a stale download from a previous extension version", async () => {
  const h = setup();
  const older = snapshots(new Date(NOW - 86_400_000).toISOString());
  for (const dataset of DATASETS)
    h.cache.set(dataset, {
      snapshot: older[dataset],
      etag: 'W/"old"',
      checkedAt: NOW,
      attemptedAt: NOW,
    });
  const store = new ReputationStore(h.dependencies);
  assert.deepEqual(await store.snapshots(), h.bundled);
  await store.refresh();
  assert.ok(h.downloads.every((call) => call.etag === null));
});

test("even total local asset failure yields an unavailable result without implicit network access", async () => {
  const h = setup();
  const store = new ReputationStore({
    ...h.dependencies,
    bundled: async () => {
      throw new Error("missing");
    },
  });
  assert.deepEqual(await store.snapshots(), {});
  assert.equal(h.downloads.length, 0);
});
