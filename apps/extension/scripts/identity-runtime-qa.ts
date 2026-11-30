/** Disposable extension profile and local RPC; captures contain synthetic identities only. */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type BrowserContext, type Page } from "@playwright/test";
import { decodeFunctionData, encodeFunctionResult, parseAbi, namehash, toHex, type Hex } from "viem";
import { packetToBytes } from "viem/ens";
import { convertReverseNodeToBytes } from "../src/lib/ensUtils";

const app = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const profile = await mkdtemp(path.join(os.tmpdir(), "walletchan-identity-qa-"));
const output = process.env.IDENTITY_QA_OUTPUT ?? "/tmp/walletchan-account-identity-qa";
const addresses = ["0x1111111111111111111111111111111111111111", "0x2222222222222222222222222222222222222222"] as const;
const abi = parseAbi([
  "function aggregate3((address target,bool allowFailure,bytes callData)[] calls) payable returns ((bool success,bytes returnData)[])",
  "function reverseWithGateways(bytes reverseName,uint256 coinType,string[] gateways) view returns (string,address,address)",
  "function reverseResolve(address addr) view returns (string)",
  "function name(bytes32 node) view returns (string)",
  "function getName(address addr) view returns (string)",
  "function resolveWithGateways(bytes name,bytes data,string[] gateways) view returns (bytes,address)",
  "function addr(bytes32 node,uint256 coinType) view returns (bytes)",
  "function text(bytes32 node,string key) view returns (string)",
  "function text(uint256 tokenId,string key) view returns (string)",
  "function computeId(string fullName) view returns (uint256)",
  "function resolve(uint256 tokenId) view returns (address)",
  "function ownerOf(uint256 tokenId) view returns (address)",
  "function tokenURI(uint256 tokenId) view returns (string)",
]);
let suffix = "eth";
const names = () => ["alice", "bob"].map((label) => `${label}.${suffix}`);
const records = () => names().map((name, index) => ({ name, address: addresses[index], hash: namehash(name) }));
const captures: Array<{ phase: string; request: any; identities: number[] }> = [];
let phase = "reverse";
const execute = (data: Hex): Hex => {
  const call = decodeFunctionData({ abi, data }) as any;
  const result = (value: any) => encodeFunctionResult({ abi, functionName: call.functionName, args: call.args, result: value } as any);
  if (call.functionName === "aggregate3") return result(call.args[0].map(({ callData }: any) => {
    try { return { success: true, returnData: execute(callData) }; }
    catch { return { success: false, returnData: "0x" }; }
  }));
  if (call.functionName === "reverseWithGateways") {
    const index = addresses.findIndex((address) => call.args[0].toLowerCase().includes(address.slice(2)));
    return result([names()[index], addresses[0], addresses[0]]);
  }
  if (["reverseResolve", "name", "getName"].includes(call.functionName)) return result("");
  if (call.functionName === "resolveWithGateways") return result([execute(call.args[1]), addresses[0]]);
  if (call.functionName === "computeId") return result(BigInt(namehash(call.args[0])));
  const record = records().find((record) => BigInt(record.hash) === BigInt(call.args[0]));
  if (call.functionName === "addr") return result(record?.address ?? "0x");
  if (call.functionName === "resolve" || call.functionName === "ownerOf") return result(record?.address ?? addresses[0]);
  if (call.functionName === "text") {
    const index = record?.address === addresses[1] ? 1 : 0;
    return result(suffix === "eth" ? `eip155:1/erc721:0x3333333333333333333333333333333333333333/${101 + index}` : `https://avatar.invalid/${index}.png`);
  }
  if (call.functionName === "tokenURI") return result(`data:application/json;base64,${Buffer.from(JSON.stringify({ image: `http://127.0.0.1:${port}/avatar/${call.args[0]}.png` })).toString("base64")}`);
  throw new Error(`Unexpected call ${call.functionName}`);
};
function nftIds(data: Hex): bigint[] {
  try {
    const call = decodeFunctionData({ abi, data }) as any;
    if (call.functionName === "aggregate3") return call.args[0].flatMap((item: any) => nftIds(item.callData));
    return call.functionName === "tokenURI" ? [call.args[0]] : [];
  } catch { return []; }
}
const server = createServer(async (request, response) => {
  response.setHeader("access-control-allow-origin", "*");
  response.setHeader("access-control-allow-headers", "content-type");
  if (request.method === "HEAD") { response.setHeader("content-type", "image/png"); response.end(); return; }
  if (request.method === "OPTIONS") { response.end(); return; }
  let body = "";
  for await (const chunk of request) body += chunk;
  const rpc = JSON.parse(body);
  const raw = body.toLowerCase();
  const identities = addresses.flatMap((address, index) => {
    const name = names()[index];
    const markers = [address.slice(2), namehash(name).slice(2), toHex(packetToBytes(name)).slice(2), toHex(name).slice(2), convertReverseNodeToBytes(address, 8453).slice(2)];
    const tokenId = nftIds(rpc.params?.[0]?.data ?? "0x").includes(BigInt(101 + index));
    return tokenId || markers.some((marker) => raw.includes(marker)) ? [index] : [];
  });
  captures.push({ phase, request: rpc, identities });
  let result;
  try { result = { jsonrpc: "2.0", id: rpc.id, result: execute(rpc.params[0].data) }; }
  catch (error) { result = { jsonrpc: "2.0", id: rpc.id, error: { code: -32000, message: String(error) } }; }
  response.setHeader("content-type", "application/json");
  response.end(JSON.stringify(result));
});
await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
const port = (server.address() as { port: number }).port;
let context: BrowserContext | undefined;
async function resolveIdentities(page: Page, requested: string[], force = false) {
  return page.evaluate(async ({ requested, force }) => Promise.all(requested.map((address) => new Promise<any>((resolve, reject) => {
    const port = chrome.runtime.connect({ name: "account-identity" });
    port.onMessage.addListener((message) => {
      if (message.type === "result") { resolve(message.identity); port.disconnect(); }
      if (message.type === "error") { reject(new Error("lookup failed")); port.disconnect(); }
    });
    port.postMessage({ address, chainId: 1, priority: 0, force });
  }))), { requested, force });
}
try {
  context = await chromium.launchPersistentContext(profile, {
    channel: "chromium", headless: true, ignoreDefaultArgs: ["--disable-extensions"],
    args: [`--disable-extensions-except=${path.join(app, "build")}`, `--load-extension=${path.join(app, "build")}`],
  });
  await context.route("https://**/*", (route) => route.abort("blockedbyclient"));
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent("serviceworker");
  const id = new URL(worker.url()).host;
  const page = await context.newPage();
  await page.goto(`chrome-extension://${id}/index.html`);
  await page.evaluate(async (endpoint) => {
    await chrome.storage.sync.set({ networksInfo: Object.fromEntries([1, 8453, 4326].map((chainId) => [String(chainId), { chainId, rpcUrl: endpoint, hidden: false }])) });
    await chrome.storage.local.remove("ensIdentityCache");
  }, `http://127.0.0.1:${port}/rpc`);
  const rejects = (page: Page, message: Record<string, unknown>) => page.evaluate((message) => new Promise<boolean>((resolve) => {
    const port = chrome.runtime.connect({ name: "account-identity" });
    port.onDisconnect.addListener(() => { void chrome.runtime.lastError; resolve(true); });
    port.postMessage(message);
    setTimeout(() => { port.disconnect(); resolve(false); }, 1500);
  }), message);
  assert.equal(await rejects(page, { address: "invalid", chainId: 1, force: false, priority: 0 }), true);
  assert.equal(await rejects(page, { address: addresses[0], chainId: 2 ** 31, force: false, priority: 0 }), true);
  const browsing = await context.newPage();
  await browsing.goto(`chrome-extension://${id}/ens-error.html`);
  assert.equal(await rejects(browsing, { address: addresses[0], chainId: 1, force: false, priority: 0 }), true);
  await browsing.close();
  assert.equal(captures.length, 0, "malformed requests and browsing documents cannot trigger lookups");
  const first = await resolveIdentities(page, [...addresses]);
  assert.deepEqual(first.map((result) => result.name), names());
  assert.ok(first.every((result) => result.avatar?.includes("avatar")), JSON.stringify(first));
  const size = captures.length;
  phase = "cache-hit";
  assert.deepEqual(await resolveIdentities(page, [...addresses]), first);
  assert.equal(captures.length, size, "fresh cached identities send no RPC");
  const secondPage = await context.newPage();
  await secondPage.goto(`chrome-extension://${id}/onboarding.html`);
  phase = "two-surfaces";
  await page.evaluate(() => chrome.storage.local.remove("ensIdentityCache"));
  await Promise.all([resolveIdentities(page, [...addresses]), resolveIdentities(secondPage, [...addresses])]);
  assert.equal(captures.length - size, size, "both surfaces share the same per-account RPC jobs");
  phase = "manual-refresh";
  const beforeRefresh = captures.length;
  await resolveIdentities(page, [...addresses], true);
  assert.equal(captures.length - beforeRefresh, size, "manual refresh bypasses a fresh cache");
  for (suffix of ["base.eth", "gwei", "mega", "wei"]) {
    phase = suffix;
    await page.evaluate(async ({ addresses, names }) => chrome.storage.local.set({ ensIdentityCache: Object.fromEntries(addresses.map((address, index) => [`1:${address}`, { name: names[index], avatar: null, resolvedAt: Date.now(), needsAvatar: true }])) }), { addresses, names: names() });
    const identities = await resolveIdentities(page, [...addresses]);
    assert.deepEqual(identities.map((identity) => identity.name), names());
    if (suffix === "wei") assert.ok(identities.every((identity) => identity.avatar === null));
    else assert.ok(identities.every((identity) => identity.avatar?.includes("avatar")), JSON.stringify(identities));
  }
  for (const capture of captures) {
    assert.equal(Array.isArray(capture.request), false, "no HTTP JSON-RPC batching");
    const call = decodeFunctionData({ abi, data: capture.request.params[0].data }) as any;
    if (call.functionName === "aggregate3") assert.ok(call.args[0].length > 0, "no empty Multicall overhead");
    assert.ok(capture.identities.length <= 1, "no request contains two account addresses, names, namehashes or NFT IDs");
  }
  assert.ok(captures.some((capture) => capture.request.params[0].data.startsWith("0xc87b56dd")), "NFT tokenURI follow-ups captured");
  await mkdir(output, { recursive: true });
  await writeFile(path.join(output, "network.json"), JSON.stringify(captures, null, 2));
  console.log(JSON.stringify({ passed: true, requests: captures.length, phases: [...new Set(captures.map((capture) => capture.phase))], capture: path.join(output, "network.json") }));
} finally {
  await mkdir(output, { recursive: true });
  await writeFile(path.join(output, "network.json"), JSON.stringify(captures, null, 2));
  await context?.close();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await rm(profile, { recursive: true, force: true });
}
