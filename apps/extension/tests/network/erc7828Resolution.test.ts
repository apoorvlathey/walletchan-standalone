import assert from "node:assert/strict";
import test from "node:test";
import { decodeFunctionData, encodeFunctionResult, parseAbi, type Hex } from "viem";
import { resolveInteroperableAddress, resolveInteroperableChain } from "../../src/lib/erc7828Resolution";
import { parseInteroperableName } from "../../src/lib/interoperableNames";

const resolver = "0x3333333333333333333333333333333333333333";
const ethereumAddress = "0x1111111111111111111111111111111111111111";
const baseAddress = "0x2222222222222222222222222222222222222222";
const abi = parseAbi([
  "function findResolver(bytes name) view returns(address,bytes32,uint256)",
  "function resolve(bytes name,bytes data) view returns(bytes)",
  "function data(bytes32 node,string key) view returns(bytes)",
  "function resolveWithGateways(bytes name,bytes data,string[] gateways) view returns(bytes,address)",
  "function addr(bytes32 node,uint256 coinType) view returns(bytes)",
]);

test("ERC-7828 uses the configured RPC, wildcard chain records, target coin types and provider-scoped cache", async () => {
  const originalChrome = globalThis.chrome, originalFetch = globalThis.fetch;
  let rpc = "https://erc7828-first.example/rpc";
  let registryData: Hex = "0x0001000002210500";
  const requests: Array<{ url: string; method: string }> = [];
  const coinTypes: bigint[] = [];
  globalThis.chrome = { storage: { sync: { get: async () => ({ networksInfo: {
    Ethereum: { chainId: 1, rpcUrl: rpc },
  } }) } } } as unknown as typeof chrome;
  const execute = (data: Hex): Hex => {
    const call = decodeFunctionData({ abi, data });
    if (call.functionName === "findResolver") return encodeFunctionResult({ abi, functionName: "findResolver", result: [resolver, `0x${"00".repeat(32)}`, 0n] });
    if (call.functionName === "resolve") {
      const inner = decodeFunctionData({ abi, data: call.args[1] });
      assert.equal(inner.functionName, "data");
      if (inner.functionName === "data") assert.equal(inner.args[1], "interoperable-address");
      return encodeFunctionResult({ abi, functionName: "resolve", result: execute(call.args[1]) });
    }
    if (call.functionName === "data") return encodeFunctionResult({ abi, functionName: "data", result: registryData });
    if (call.functionName === "resolveWithGateways") return encodeFunctionResult({ abi, functionName: "resolveWithGateways", result: [execute(call.args[1]), resolver] });
    if (call.functionName === "addr") {
      coinTypes.push(call.args[1]);
      return encodeFunctionResult({ abi, functionName: "addr", result: call.args[1] === 60n ? ethereumAddress : baseAddress });
    }
    throw new Error("unexpected RPC call");
  };
  globalThis.fetch = async (input, init) => {
    const url = String(input), request = JSON.parse(String(init?.body));
    assert.equal(url, rpc);
    assert.equal(Array.isArray(request), false);
    requests.push({ url, method: request.method });
    return Response.json({ jsonrpc: "2.0", id: request.id, result: execute(request.params[0].data) });
  };
  try {
    const parsed = parseInteroperableName("alice.eth@provider-scope-test");
    assert.equal(await resolveInteroperableChain(parsed), 8453);
    const afterFirst = requests.length;
    assert.equal(await resolveInteroperableChain(parsed), 8453);
    assert.equal(requests.length, afterFirst, "chain metadata cache avoids repeat queries");
    assert.equal(await resolveInteroperableAddress(parsed, 8453), baseAddress);
    assert.equal(await resolveInteroperableAddress(parsed, 1), ethereumAddress);
    assert.deepEqual(coinTypes, [2147492101n, 60n]);
    assert.equal(await resolveInteroperableAddress(parseInteroperableName("alice.gwei@eip155:8453"), 8453), baseAddress,
      "qualified names use ENS rather than a similarly suffixed independent name service");
    rpc = "https://erc7828-second.example/rpc";
    registryData = "0x00010000010100";
    assert.equal(await resolveInteroperableChain(parsed), 1, "changing RPC never reuses another provider's cache");
    registryData = "0x00010002010100";
    await assert.rejects(resolveInteroperableChain(parseInteroperableName("alice.eth@non-evm-test")), /non-EVM/);
    registryData = "0x";
    await assert.rejects(resolveInteroperableChain(parseInteroperableName("alice.eth@ethereum")), /Unsupported chain registry/);
    const beforeExplicit = requests.length;
    assert.equal(await resolveInteroperableChain(parseInteroperableName("alice.eth@eip155:8453")), 8453);
    const raw = parseInteroperableName("0xFe89cc7aBB2C4183683ab71653C4cdc9B02D44b7@eip155:1#80B12379");
    assert.equal(await resolveInteroperableAddress(raw, 1), raw.addressOrName);
    await assert.rejects(resolveInteroperableAddress({ ...raw, checksum: "00000000" }, 1), /checksum/);
    assert.equal(requests.length, beforeExplicit, "raw explicit-chain addresses and checksums need no RPC");
  } finally { globalThis.chrome = originalChrome; globalThis.fetch = originalFetch; }
});
