import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { DirectoryManager } from "../src/directory/manager.js";
import { DirectoryRepository } from "../src/directory/repository.js";
import {
  DIRECTORY_REFRESH_MS,
  normalizeCuratedDomains,
  normalizeProtocols,
  parseDirectorySnapshot,
} from "../src/directory/model.js";
import { fetchDirectory } from "../src/directory/source.js";

const protocols = [{ name: "Example", url: "https://app.example.com/" }];
const curatedDomains = {
  whitelist: ["example.com"],
  blacklist: ["bad.example"],
};
const data = { protocols: normalizeProtocols(protocols), curatedDomains };
const snapshot = {
  schemaVersion: 1 as const,
  fetchedAt: "2026-11-30T00:00:00.000Z",
  ...data,
};

test("directory filters dead and invalid URLs, deduplicates, and preserves exact hosts", () => {
  assert.deepEqual(
    normalizeProtocols([
      ...protocols,
      ...protocols,
      { name: "Dead", url: "https://dead.example", deadFrom: 123 },
      { name: "Dead URL", url: "https://dead.example", deadUrl: true },
      { name: "Missing" },
      { name: "Script", url: "javascript:alert(1)" },
      { name: "Credentials", url: "https://secret@example.com/" },
      { name: "Port", url: "https://example.com:1234/" },
    ]),
    data.protocols,
  );
  assert.throws(() => normalizeProtocols({ protocols }));
  assert.throws(() => normalizeProtocols([]));
  assert.throws(() =>
    normalizeProtocols([{ name: "Invalid", url: "not a URL" }]),
  );
  assert.throws(() =>
    normalizeCuratedDomains({
      whitelist: ["https://example.com"],
      blacklist: [],
    }),
  );
  assert.equal(
    parseDirectorySnapshot({
      ...snapshot,
      protocols: [{ ...data.protocols[0], hostname: "spoof.example" }],
    }),
    null,
  );
});

test("source uses fixed bulk URLs without credentials, redirects, or per-domain searches", async () => {
  const calls: string[] = [];
  const result = await fetchDirectory(async (url, init) => {
    calls.push(String(url));
    assert.equal(init?.credentials, "omit");
    assert.equal(init?.redirect, "error");
    assert.equal(init?.referrerPolicy, "no-referrer");
    assert.equal(init?.body, undefined);
    return Response.json(
      String(url).endsWith("/protocols") ? protocols : curatedDomains,
    );
  });
  assert.deepEqual(result, data);
  assert.equal(calls.length, 2);
  assert.ok(calls.every((url) => !new URL(url).search));
});

test("source rejects HTTP failures, malformed payloads, and chunked bodies beyond the byte cap", async () => {
  await assert.rejects(
    fetchDirectory(async () => new Response(null, { status: 503 })),
  );
  await assert.rejects(
    fetchDirectory(async () => Response.json({ wrong: true })),
  );
  await assert.rejects(fetchDirectory(async () => new Response("{")));
  await assert.rejects(
    fetchDirectory(
      async () =>
        new Response("x", {
          headers: { "content-length": String(30 * 1024 * 1024) },
        }),
    ),
    /too large/,
  );
  await assert.rejects(
    fetchDirectory(async (url) => {
      if (String(url).endsWith("/protocols")) return Response.json(protocols);
      return new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new Uint8Array(2 * 1024 * 1024 + 1));
            controller.close();
          },
        }),
      );
    }),
    /too large/,
  );
});

test("directory persists across restarts, refreshes at 12h, and retains last good data on failure", async (t) => {
  const path = await mkdtemp(join(tmpdir(), "walletchan-directory-"));
  t.after(() => rm(path, { recursive: true, force: true }));
  const repository = new DirectoryRepository(path);
  await repository.save(snapshot);
  let now = Date.parse(snapshot.fetchedAt);
  let calls = 0;
  let fail = false;
  const fetchSource = async () => {
    calls++;
    if (fail) throw new Error("offline");
    return data;
  };
  const manager = new DirectoryManager(repository, fetchSource, () => now);
  await manager.start();
  t.after(() => manager.stop());
  await manager.refresh();
  assert.equal(calls, 0);
  now += DIRECTORY_REFRESH_MS - 1;
  await manager.refresh();
  assert.equal(calls, 0);
  now++;
  await Promise.all([manager.refresh(), manager.refresh()]);
  assert.equal(calls, 1);
  const updated = manager.snapshot;
  assert.equal(updated?.fetchedAt, new Date(now).toISOString());
  fail = true;
  now += DIRECTORY_REFRESH_MS;
  await assert.rejects(manager.refresh());
  assert.deepEqual(manager.snapshot, updated);
  assert.deepEqual(await repository.load(), updated);
  await writeFile(join(path, "directory.current.json"), "{corrupt");
  assert.deepEqual(await repository.load(), snapshot);
  await repository.save(updated!);
  await writeFile(join(path, "directory.current.json"), "{corrupt again");
  assert.deepEqual(await repository.load(), snapshot);
});

test("cold-start downloads are single flight and do not delay startup", async (t) => {
  const path = await mkdtemp(join(tmpdir(), "walletchan-directory-cold-"));
  t.after(() => rm(path, { recursive: true, force: true }));
  let resolve!: (value: typeof data) => void;
  let calls = 0;
  const manager = new DirectoryManager(new DirectoryRepository(path), () => {
    calls++;
    return new Promise((done) => {
      resolve = done;
    });
  });
  await manager.start();
  t.after(() => manager.stop());
  assert.equal(manager.snapshot, null);
  const first = manager.refresh();
  assert.equal(first, manager.refresh());
  assert.equal(calls, 1);
  resolve(data);
  await first;
  assert.deepEqual(manager.snapshot?.protocols, data.protocols);
});
