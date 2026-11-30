import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";

const require = createRequire(import.meta.url);
const sdkDirectory = path.dirname(require.resolve("@walletconnect/core"));

// Run the actual installed artifacts outside the SDK's test-mode INIT bypass.
// The enabled control proves INIT executes; fetch never leaves this process.
for (const artifact of ["index.js", "index.cjs"]) {
  test(`${artifact}: disabled telemetry blocks INIT and the send boundary`, () => {
    const result = spawnSync(process.execPath, ["--input-type=module", "--eval", String.raw`
      import assert from "node:assert/strict";
      import { pathToFileURL } from "node:url";
      const { EventClient } = await import(pathToFileURL(process.argv[1]).href);
      const requests = [];
      globalThis.fetch = async (url, options) => {
        requests.push({ url, events: JSON.parse(options.body) });
        return new Response(null, { status: 204 });
      };
      const logger = {
        level: "silent", bindings: () => ({}), child() { return this; },
        trace() {}, debug() {}, info() {}, warn(error) { throw error; }, error() {}, fatal() {},
      };
      const values = new Map([
        ["existing-session", { topic: "preserved-session" }],
        ["existing-keychain", "preserved-keychain"],
      ]);
      const writes = [];
      let reads = 0, clientIdReads = 0, listeners = 0;
      const core = {
        projectId: "privacy-test", customStoragePrefix: "privacy-test",
        storage: {
          async getItem() { reads++; return [{ eventId: "old-event", props: { type: "ERROR" } }]; },
          async setItem(key, value) { writes.push(key); values.set(key, value); },
        },
        crypto: { async getClientId() { clientIdReads++; return "synthetic-client-id"; } },
        relayer: { protocol: "irn", version: 2 },
        heartbeat: { on() { listeners++; } },
      };
      const disabled = new EventClient(core, logger, false);
      await disabled.init();
      assert.equal(requests.length, 0, "INIT must not send analytics with telemetry disabled");
      assert.equal(clientIdReads, 0, "disabled INIT must not read the persistent client ID");
      assert.equal(reads, 0, "disabled telemetry must not restore old analytics");
      assert.equal(listeners, 0, "disabled telemetry must not install analytics timers");
      assert.deepEqual(values.get(disabled.storageKey), [], "old analytics must be cleared locally");
      assert.deepEqual(writes, [disabled.storageKey]);
      assert.deepEqual(values.get("existing-session"), { topic: "preserved-session" });
      assert.equal(values.get("existing-keychain"), "preserved-keychain");
      const event = disabled.createEvent({ properties: { topic: "fixture", trace: [] } });
      event.setError("PAIRING_ERROR");
      assert.equal(disabled.getEvent({ eventId: event.eventId }), undefined);
      // Exercise the runtime-private sink too, guarding future callers/queued flushes.
      await disabled.sendEvent([{ props: { event: "ERROR" } }]);
      assert.equal(requests.length, 0, "the analytics sink must also respect opt-out");
      const enabled = new EventClient({
        ...core, storage: { async getItem() { return []; }, async setItem() {} },
      }, logger, true);
      await enabled.init();
      assert.equal(requests.length, 1, "positive control must execute real SDK INIT");
      assert.equal(requests[0].events[0].props.event, "INIT");
      assert.equal(requests[0].events[0].props.properties.client_id, "synthetic-client-id");
    `, path.join(sdkDirectory, artifact)], {
      encoding: "utf8",
      timeout: 20_000,
      env: { ...process.env, NODE_ENV: "production" },
    });
    assert.equal(result.status, 0, result.stderr || result.stdout);
  });
}

test("every extension-owned Core explicitly opts out of telemetry", () => {
  const source = fs.readFileSync(
    new URL("../../src/chrome/walletConnect/client.ts", import.meta.url), "utf8",
  );
  const constructors = source.match(/new Core\(\{[\s\S]*?\}\)/g) ?? [];
  assert.equal(constructors.length, 1);
  assert.match(constructors[0], /telemetryEnabled:\s*false/);
});
