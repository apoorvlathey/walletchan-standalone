import assert from "node:assert/strict";
import test from "node:test";
import {
  registerReputationRefreshLifecycle,
  REPUTATION_REFRESH_ALARM,
} from "../../src/chrome/background/lifecycle/reputationRefresh";

test("listener registration is synchronous, existing alarms survive, and only the matching alarm refreshes", async () => {
  let listener!: (alarm: { name: string }) => void;
  let refreshed = 0;
  const dependencies = {
    alarms: {
      onAlarm: {
        addListener: (fn: typeof listener) => {
          listener = fn;
        },
      },
      get: async () => ({ name: REPUTATION_REFRESH_ALARM }),
      create: async () => assert.fail("must not postpone an existing alarm"),
    },
    initialize: async () => {},
    refresh: async () => {
      refreshed++;
    },
  };
  registerReputationRefreshLifecycle(dependencies as any);
  assert.equal(typeof listener, "function");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(refreshed, 1);
  listener({ name: "unrelated" });
  assert.equal(refreshed, 1);
  listener({ name: REPUTATION_REFRESH_ALARM });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(refreshed, 2);
});

test("missing browser alarms still permit bundled coverage and do not block startup", async () => {
  let initialized = false;
  registerReputationRefreshLifecycle({
    alarms: undefined,
    initialize: async () => {
      initialized = true;
    },
    refresh: async () => {},
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(initialized, true);
});

test("unavailable alarms or cache initialization cannot throw through wallet startup", async () => {
  let registered = false;
  registerReputationRefreshLifecycle({
    alarms: {
      onAlarm: {
        addListener: () => {
          registered = true;
        },
      },
      get: async () => {
        throw new Error("alarms unavailable");
      },
      create: async () => assert.fail(),
    },
    initialize: async () => {
      throw new Error("cache unavailable");
    },
    refresh: async () => assert.fail("initialization failed"),
  } as any);
  assert.equal(registered, true);
  await new Promise((resolve) => setImmediate(resolve));
});
