import assert from "node:assert/strict";
import test from "node:test";
import { IDBFactory } from "fake-indexeddb";
import { reputationRepository } from "../../src/chrome/dapp/reputation/repository";
import { NOW, snapshots } from "./reputationFixtures";

test("additive DB creation and repeated opens preserve every legacy chrome.storage record", async () => {
  const previous = globalThis.indexedDB;
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  try {
    const legacy = Object.freeze({
      accounts: [{ id: "existing" }],
      pkVault: "unchanged",
      dappPermissions: { "https://example.com": true },
      pendingDappConnectionRequests: [{ id: "pending" }],
    });
    const before = structuredClone(legacy);
    const repository = reputationRepository();
    assert.equal(await repository.read("phishing"), undefined);
    const record = {
      snapshot: snapshots().phishing,
      etag: null,
      checkedAt: NOW,
      attemptedAt: NOW,
    };
    await repository.write("phishing", record);
    assert.deepEqual(await reputationRepository().read("phishing"), record);
    assert.deepEqual(legacy, before);
  } finally {
    Object.assign(globalThis, { indexedDB: previous });
  }
});
