import assert from "node:assert/strict";
import test from "node:test";
import {
  encodeAbiParameters,
  encodeFunctionResult,
  type Address,
  type PublicClient,
} from "viem";

import {
  callSimulatorWithLogs,
  successfulTraceLogs,
} from "../../src/chrome/simulation/simulatorCall";
import { SIMULATOR_ABI } from "../../src/chrome/simulation/simulatorContract";
import { buildIsolatedSimulatorOverride } from "../../src/chrome/simulation/simulatorOverride";

const OWNER: Address = "0x1111111111111111111111111111111111111111";
const PEER = "0x2222222222222222222222222222222222222222";
const TOKEN: Address = "0x3333333333333333333333333333333333333333";
const topic = (address: string) => `0x${"0".repeat(24)}${address.slice(2)}`;
const log = {
  address: TOKEN,
  topics: [
    "0xc3d58168c5ae7397731d063d5bbf3d657854427343f4c083240f7aacaa2d0f62",
    topic(PEER),
    topic(OWNER),
    topic(PEER),
  ],
  data: encodeAbiParameters(
    [{ type: "uint256" }, { type: "uint256" }],
    [7n, 3n],
  ),
};
const data = encodeFunctionResult({
  abi: SIMULATOR_ABI,
  functionName: "simulate",
  result: [true, 0n, [], [], []],
});
const call = {
  account: OWNER,
  to: OWNER,
  data: "0x12345678" as const,
  gas: 10_000_000n,
  stateOverride: [buildIsolatedSimulatorOverride(OWNER, 123n)],
};

test("logged simulation keeps bytecode result, exact overrides and ERC-1155 events together", async () => {
  let seen: any;
  const client = {
    request: async (args: unknown) => {
      seen = args;
      return [{ calls: [{ status: "0x1", returnData: data, logs: [log] }] }];
    },
    call: async () => ({ data }),
  } as unknown as PublicClient;
  const result = await callSimulatorWithLogs(client, call);
  assert.equal(result.data, data);
  assert.deepEqual(result.erc1155Deltas, [
    { token: TOKEN, tokenId: 7n, delta: -3n },
  ]);
  assert.equal(seen.params[0].blockStateCalls[0].calls[0].gas, "0x989680");
  assert.equal(
    seen.params[0].blockStateCalls[0].stateOverrides[OWNER].balance,
    "0x7b",
  );
  assert.equal(
    seen.params[0].blockStateCalls[0].stateOverrides[OWNER].state[
      `0x${"00".repeat(32)}`
    ],
    `0x${"00".repeat(32)}`,
  );
});

test("unsupported simulateV1 falls back to callTracer logs and discards reverted subtrees", async () => {
  const methods: string[] = [];
  const client = {
    request: async ({ method }: { method: string }) => {
      methods.push(method);
      if (method === "eth_simulateV1") throw { code: -32601 };
      return {
        output: data,
        calls: [
          { logs: [log] },
          { error: "execution reverted", calls: [{ logs: [log] }] },
        ],
      };
    },
    call: async () => ({ data }),
  } as unknown as PublicClient;
  const result = await callSimulatorWithLogs(client, call);
  assert.deepEqual(methods, ["eth_simulateV1", "debug_traceCall"]);
  assert.equal(result.erc1155Deltas?.[0].delta, -3n);
});

test("unsupported or malformed logging APIs preserve eth_call and respect cooldowns", async () => {
  for (const response of [
    null,
    [{ calls: [{ status: "0x0", returnData: data, logs: [log] }] }],
    [{ calls: [{ status: "0x1", returnData: "0x01", logs: [] }] }],
  ]) {
    const methods: string[] = [];
    const client = {
      request: async ({ method }: { method: string }) => {
        methods.push(method);
        return response;
      },
      call: async (args: unknown) => {
        assert.equal(args, call);
        return { data };
      },
    } as unknown as PublicClient;
    assert.deepEqual(await callSimulatorWithLogs(client, call), { data });
    assert.deepEqual(await callSimulatorWithLogs(client, call), { data });
    assert.deepEqual(methods, ["eth_simulateV1", "debug_traceCall"]);
  }
});

test("trace limits fail closed instead of publishing incomplete NFT nets", () => {
  assert.equal(successfulTraceLogs({ logs: Array(8193).fill(log) }), null);
  assert.equal(
    successfulTraceLogs({ calls: Array(513).fill({ logs: [log] }) }),
    null,
  );
  assert.deepEqual(
    successfulTraceLogs({ error: "reverted", calls: [{ logs: [log] }] }),
    [],
  );
});

test("different optional execution output cannot change primary assets or the revert verdict", async () => {
  const reverted = encodeFunctionResult({
    abi: SIMULATOR_ABI,
    functionName: "simulate",
    result: [false, 0n, [], [], []],
  });
  const client = {
    request: async () => [
      { calls: [{ status: "0x1", returnData: data, logs: [log] }] },
    ],
    call: async () => ({ data: reverted }),
  } as unknown as PublicClient;
  assert.deepEqual(await callSimulatorWithLogs(client, call), {
    data: reverted,
  });
});

test("a simulateV1 output mismatch still permits an exact callTracer result", async () => {
  const primary = encodeFunctionResult({
    abi: SIMULATOR_ABI, functionName: "simulate", result: [true, -1n, [], [], []],
  });
  const methods: string[] = [];
  const client = {
    request: async ({ method }: { method: string }) => {
      methods.push(method);
      return method === "eth_simulateV1"
        ? [{ calls: [{ status: "0x1", returnData: data, logs: [log] }] }]
        : { output: primary, logs: [log] };
    },
    call: async () => ({ data: primary }),
  } as unknown as PublicClient;
  const result = await callSimulatorWithLogs(client, call);
  assert.deepEqual(methods, ["eth_simulateV1", "debug_traceCall"]);
  assert.equal(result.data, primary);
  assert.equal(result.erc1155Deltas?.[0].delta, -3n);
});
