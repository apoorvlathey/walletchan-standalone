/** Real Send UI and pending-review intake against disposable local chains. Never signs or broadcasts. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type BrowserContext } from "@playwright/test";
import { createPublicClient, decodeFunctionData, encodeFunctionResult, http, namehash, parseAbi, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { completeQaOnboarding } from "./extension-onboarding-qa-support";
import { normalizeNetworksInfo } from "../src/lib/chains";
import { RPC_URLS } from "../src/constants/chainRegistry";

const app = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const output = process.env.ERC7828_QA_OUTPUT ?? "/tmp/walletchan-erc7828-qa";
const key = `0x${"11".repeat(32)}` as const;
const sender = privateKeyToAccount(key);
const recipientMainnet = "0x1111111111111111111111111111111111111111";
const recipientBase = "0x2222222222222222222222222222222222222222";
const resolver = "0x3333333333333333333333333333333333333333";
const abi = parseAbi([
  "function findResolver(bytes name) view returns(address,bytes32,uint256)",
  "function resolve(bytes name,bytes data) view returns(bytes)",
  "function data(bytes32 node,string key) view returns(bytes)",
  "function resolveWithGateways(bytes name,bytes data,string[] gateways) view returns(bytes,address)",
  "function addr(bytes32 node,uint256 coinType) view returns(bytes)",
]);
const nodes: ReturnType<typeof spawn>[] = [];
const servers: ReturnType<typeof createServer>[] = [];
const rpcUrls = new Map<number, string>();
const clients = new Map<number, ReturnType<typeof createPublicClient>>();
const captures: Array<{ chain: number; phase: string; method: string; params: unknown[] }> = [];
const coinTypes: string[] = [];
const releaseSlow: Array<() => void> = [];
let slowStarted = false, phase = "setup";
let context: BrowserContext | undefined, profile: string | undefined;
async function waitFor(predicate: () => boolean | Promise<boolean>, label: string, timeout = 20_000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) { if (await predicate()) return; await new Promise((resolve) => setTimeout(resolve, 100)); }
  throw new Error(`Timed out: ${label}`);
}
async function freePort() {
  const reservation = createServer();
  await new Promise<void>((resolve) => reservation.listen(0, "127.0.0.1", resolve));
  const port = (reservation.address() as { port: number }).port;
  await new Promise<void>((resolve) => reservation.close(() => resolve()));
  return port;
}
function ensResult(data: Hex): Hex | null {
  let call;
  try { call = decodeFunctionData({ abi, data }); } catch { return null; }
  if (call.functionName === "findResolver") return encodeFunctionResult({ abi, functionName: "findResolver", result: [resolver, `0x${"00".repeat(32)}`, 0n] });
  if (call.functionName === "resolve") return encodeFunctionResult({ abi, functionName: "resolve", result: ensResult(call.args[1])! });
  if (call.functionName === "data") {
    const node = call.args[0];
    const value = node === namehash("base.on.eth") ? "0x0001000002210500"
      : node === namehash("solana.on.eth") ? `0x0001000220${"11".repeat(32)}00`
      : node === namehash("ethereum.on.eth") || node === namehash("slow.on.eth") ? "0x00010000010100" : "0x";
    return encodeFunctionResult({ abi, functionName: "data", result: value as Hex });
  }
  if (call.functionName === "resolveWithGateways") return encodeFunctionResult({ abi, functionName: "resolveWithGateways", result: [ensResult(call.args[1])!, resolver] });
  if (call.functionName === "addr") {
    coinTypes.push(String(call.args[1]));
    return encodeFunctionResult({ abi, functionName: "addr", result: call.args[1] === 60n ? recipientMainnet : recipientBase });
  }
  return null;
}
try {
  await mkdir(output, { recursive: true });
  for (const chain of [1, 8453]) {
    const port = await freePort(), nodeRpc = `http://127.0.0.1:${port}`;
    nodes.push(spawn("anvil", ["--port", String(port), "--host", "127.0.0.1", "--chain-id", String(chain), "--silent"], { stdio: "ignore" }));
    const client = createPublicClient({ transport: http(nodeRpc, { retryCount: 0 }), cacheTime: 0 });
    clients.set(chain, client);
    await waitFor(async () => { try { return await client.getChainId() === chain; } catch { return false; } }, "local node");
    await client.request({ method: "anvil_setBalance" as any, params: [sender.address, "0x8ac7230489e80000"] as any });
    const server = createServer(async (request, response) => {
      response.setHeader("access-control-allow-origin", "*");response.setHeader("access-control-allow-headers", "*");
      if (request.method === "OPTIONS") { response.end(); return; }
      try {
        let body = "";for await (const chunk of request) body += chunk;
        const rpc = JSON.parse(body);
        captures.push({ chain, phase, method: rpc.method, params: rpc.params ?? [] });
        let result: Hex | null = null;
        if (chain === 1 && rpc.method === "eth_call" && rpc.params?.[0]?.data) {
          try {
            const call = decodeFunctionData({ abi, data: rpc.params[0].data });
            if (call.functionName === "resolve") {
              const inner = decodeFunctionData({ abi, data: call.args[1] });
              if (inner.functionName === "data" && inner.args[0] === namehash("slow.on.eth")) {
                slowStarted = true;
                await new Promise<void>((resolve) => releaseSlow.push(resolve));
              }
            }
          } catch { /* Non-ENS wallet reads go to Anvil unchanged. */ }
          result = ensResult(rpc.params[0].data);
        }
        response.setHeader("content-type", "application/json");
        if (result !== null) response.end(JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result }));
        else response.end(await (await fetch(nodeRpc, { method: "POST", headers: { "content-type": "application/json" }, body })).text());
      } catch { response.statusCode = 500;response.end("{}"); }
    });
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    rpcUrls.set(chain, `http://127.0.0.1:${(server.address() as { port: number }).port}`);
  }
  profile = await mkdtemp(path.join(os.tmpdir(), "walletchan-erc7828-"));
  context = await chromium.launchPersistentContext(profile, {
    channel: "chromium", headless: true, viewport: { width: 360, height: 780 },
    ignoreDefaultArgs: ["--disable-extensions"], proxy: { server: "http://127.0.0.1:9", bypass: "127.0.0.1,localhost" },
    args: [`--disable-extensions-except=${path.join(app, "build")}`, `--load-extension=${path.join(app, "build")}`],
  });
  const defaults: string[] = [];
  context.on("request", (request) => { if ([RPC_URLS[1], RPC_URLS[8453]].some((url) => new URL(url).host === new URL(request.url()).host)) defaults.push(request.url()); });
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent("serviceworker");
  const id = new URL(worker.url()).host;
  const page = await context.newPage();page.setDefaultTimeout(15_000);
  await page.goto(`chrome-extension://${id}/onboarding.html`);
  const networks = normalizeNetworksInfo({ Ethereum: { chainId: 1, rpcUrl: rpcUrls.get(1)! }, Base: { chainId: 8453, rpcUrl: rpcUrls.get(8453)! } });
  for (const entry of Object.values(networks)) entry.hidden = entry.chainId !== 1 && entry.chainId !== 8453;
  await page.evaluate((networksInfo) => chrome.storage.sync.set({ networksInfo }), networks);
  await completeQaOnboarding(page, { wallet: "privateKey", password: "ERC7828-local-fixture!", privateKey: key, bankrApiKey: "unused-fixture" });
  await page.evaluate(() => chrome.storage.sync.set({ chainName: "Ethereum" }));
  await page.goto(`chrome-extension://${id}/index.html`);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  const input = page.getByRole("combobox", { name: "Recipient address, name service, wallet, or contact" });
  const amount = page.locator("#send-amount"), review = page.getByRole("button", { name: "Review send", exact: true });
  await input.waitFor();
  phase = "matching";
  await input.fill("wallet.ensdao.eth@ethereum");await amount.fill("0.01");
  await waitFor(async () => await review.isEnabled(), "matching ENS recipient");
  phase = "checksum";
  await input.fill("0xFe89cc7aBB2C4183683ab71653C4cdc9B02D44b7@eip155:1#00000000");
  await page.getByText("Recipient checksum does not match this address and network.", { exact: true }).waitFor();
  assert.equal(await review.isEnabled(), false);
  await input.fill("0xFe89cc7aBB2C4183683ab71653C4cdc9B02D44b7@eip155:1#80B12379");
  await waitFor(async () => await review.isEnabled(), "valid checksum");
  phase = "unsupported";
  await input.fill("wallet.ensdao.eth@solana");
  await page.getByText(/non-EVM network/).waitFor();assert.equal(await review.isEnabled(), false);
  await input.fill(`${recipientBase}@eip155:99999`);
  await page.getByText("Add this network in Settings → Networks before sending.", { exact: true }).waitFor();
  assert.equal(await review.isEnabled(), false);
  phase = "stale";
  await input.fill("wallet.ensdao.eth@slow");
  await waitFor(() => slowStarted, "held chain lookup");
  await input.fill("wallet.ensdao.eth@base");
  await page.getByRole("button", { name: "Switch to Base", exact: true }).waitFor();
  releaseSlow.splice(0).forEach((release) => release());
  await page.getByText("Recipient chain mismatch", { exact: true }).waitFor();
  assert.equal(await review.isEnabled(), false);
  await page.screenshot({ path: path.join(output, "network-mismatch.png"), fullPage: true });
  phase = "switch";
  await page.getByRole("button", { name: "Switch to Base", exact: true }).click();
  assert.equal(await amount.inputValue(), "", "network switch clears the old amount");
  await amount.fill("0.02");
  await waitFor(async () => await review.isEnabled(), "resolved Base recipient after switch");
  assert.equal(await page.getByText("Recipient chain mismatch", { exact: true }).count(), 0);
  await page.screenshot({ path: path.join(output, "matching-base.png"), fullPage: true });
  phase = "review";
  await review.click();
  let pending: any;
  await waitFor(async () => {
    const rows = await page.evaluate(() => chrome.runtime.sendMessage({ type: "getPendingTxRequests" }));
    pending = rows.find((row: any) => row.tx?.chainId === 8453);
    return !!pending;
  }, "pinned Base transaction review");
  assert.equal(pending.tx.to.toLowerCase(), recipientBase.toLowerCase());
  assert.equal(pending.tx.chainId, 8453);
  assert.notEqual(pending.tx.to.toLowerCase(), recipientMainnet.toLowerCase());
  assert.equal(BigInt(pending.tx.value), 20000000000000000n);
  await page.evaluate((txId) => chrome.runtime.sendMessage({ type: "rejectTransaction", txId }), pending.id);
  for (const client of clients.values()) assert.equal(await client.getTransactionCount({ address: sender.address }), 0, "QA must not broadcast");
  assert.ok(coinTypes.includes("60") && coinTypes.includes("2147492101"));
  assert.deepEqual(defaults, []);
  await writeFile(path.join(output, "review.json"), JSON.stringify({ chainId: pending.tx.chainId, to: pending.tx.to, value: pending.tx.value }, null, 2));
  console.log(JSON.stringify({ success: true, chainId: pending.tx.chainId, rpcRequests: captures.length, defaultRpcRequests: defaults.length, output }));
} finally {
  releaseSlow.splice(0).forEach((release) => release());
  await mkdir(output, { recursive: true });await writeFile(path.join(output, "network.json"), JSON.stringify({ captures, coinTypes }, null, 2));
  await context?.close();
  for (const server of servers) { server.closeAllConnections();await new Promise<void>((resolve) => server.close(() => resolve())); }
  nodes.forEach((node) => node.kill("SIGTERM"));
  if (profile) await rm(profile, { recursive: true, force: true });
}
