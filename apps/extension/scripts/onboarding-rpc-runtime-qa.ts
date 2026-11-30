/** Disposable profiles and a local Ethereum node; no user wallet or live funds. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type BrowserContext, type Page } from "@playwright/test";
import { createPublicClient, http, type Address } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { completeQaOnboarding } from "./extension-onboarding-qa-support";
import { RPC_URLS, VIEM_CHAINS } from "../src/constants/chainRegistry";

const app = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const output = process.env.ONBOARDING_RPC_QA_OUTPUT ?? "/tmp/walletchan-onboarding-rpc-qa";
const privateKey = `0x${"11".repeat(32)}` as const;
const testAccount = privateKeyToAccount(privateKey);
const password = "Onboarding-RPC-fixture-2026!";
const token: Address = "0x5555555555555555555555555555555555555555";
const profiles: string[] = [];
const contexts: BrowserContext[] = [];
const captures: Array<{ wallet: string; phase: string; method: string; params: unknown[]; path: string }> = [];
let wallet = "", phase = "startup";
const defaults = new Set([RPC_URLS[1], ...VIEM_CHAINS[1].rpcUrls.default.http].map((url) => new URL(url).host));
const defaultAttempts: string[] = [];
const reservation = createServer();
await new Promise<void>((resolve) => reservation.listen(0, "127.0.0.1", resolve));
const nodePort = (reservation.address() as { port: number }).port;
await new Promise<void>((resolve) => reservation.close(() => resolve()));
const nodeRpc = `http://127.0.0.1:${nodePort}`;
const node = spawn("anvil", ["--port", String(nodePort), "--host", "127.0.0.1", "--chain-id", "1", "--silent"], { stdio: "ignore" });
const client = createPublicClient({ transport: http(nodeRpc, { retryCount: 0 }), cacheTime: 0 });
const proxy = createServer(async (request, response) => {
  response.setHeader("access-control-allow-origin", "*");
  response.setHeader("access-control-allow-headers", "*");
  if (request.method === "OPTIONS") { response.end(); return; }
  try {
    let body = "";
    for await (const chunk of request) body += chunk;
    const rpc = JSON.parse(body);
    captures.push({ wallet, phase, method: rpc.method, params: rpc.params ?? [], path: request.url ?? "" });
    response.setHeader("content-type", "application/json");
    if (request.url === "/wrong") { response.end(JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result: "0x2105" })); return; }
    if (request.url === "/offline") { response.statusCode = 503; response.end("{}"); return; }
    const forwarded = await fetch(nodeRpc, { method: "POST", headers: { "content-type": "application/json" }, body });
    response.end(await forwarded.text());
  } catch { response.statusCode = 500; response.end("{}"); }
});
async function waitFor(predicate: () => boolean | Promise<boolean>, label: string, timeout = 20_000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Timed out: ${label}`);
}
async function activeRpc(page: Page) {
  return page.evaluate(async () => {
    const { networksInfo } = await chrome.storage.sync.get("networksInfo");
    return Object.values(networksInfo ?? {}).find((entry: any) => entry.chainId === 1) as { rpcUrl: string } | undefined;
  });
}
try {
  await mkdir(output, { recursive: true });
  await waitFor(async () => { try { return await client.getChainId() === 1; } catch { return false; } }, "local Ethereum node");
  await client.request({ method: "anvil_setBalance" as any, params: [testAccount.address, "0x8ac7230489e80000"] as any });
  await client.request({ method: "anvil_setCode" as any, params: [token, "0x670de0b6b3a764000060005260206000f3"] as any });
  await new Promise<void>((resolve) => proxy.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(proxy.address() as { port: number }).port}`;
  const rpcUrl = `${origin}/rpc`;
  for (wallet of ["privateKey", "seedImport", "seedCreate"] as const) {
    phase = "welcome";
    const profile = await mkdtemp(path.join(os.tmpdir(), "walletchan-onboarding-rpc-"));
    profiles.push(profile);
    const context = await chromium.launchPersistentContext(profile, {
      channel: "chromium", headless: true, viewport: { width: 1100, height: 850 },
      ignoreDefaultArgs: ["--disable-extensions"],
      proxy: { server: "http://127.0.0.1:9", bypass: "127.0.0.1,localhost" },
      args: [`--disable-extensions-except=${path.join(app, "build")}`, `--load-extension=${path.join(app, "build")}`],
    });
    contexts.push(context);
    context.on("request", (request) => { if (defaults.has(new URL(request.url()).host)) defaultAttempts.push(request.url()); });
    const worker = context.serviceWorkers()[0] ?? await context.waitForEvent("serviceworker");
    const id = new URL(worker.url()).host;
    const page = await context.newPage();
    page.setDefaultTimeout(15_000);
    page.setDefaultNavigationTimeout(20_000);
    await page.goto(`chrome-extension://${id}/onboarding.html`);
    await page.getByRole("button", { name: "Configure Ethereum RPC", exact: true }).waitFor();
    assert.equal(captures.filter((item) => item.wallet === wallet).length, 0, "welcome must not contact Ethereum");
    assert.deepEqual(defaultAttempts, []);
    if (wallet === "privateKey") {
      await page.screenshot({ path: path.join(output, "welcome.png"), fullPage: true });
      await page.setViewportSize({ width: 360, height: 780 });
      await page.screenshot({ path: path.join(output, "welcome-narrow.png"), fullPage: true });
      await page.setViewportSize({ width: 1100, height: 850 });
    }
    await page.getByRole("button", { name: "Configure Ethereum RPC", exact: true }).click();
    const input = page.getByLabel("RPC URL", { exact: true });
    await input.waitFor();
    await waitFor(async () => !!await input.inputValue(), "RPC settings load");
    assert.equal(captures.filter((item) => item.wallet === wallet).length, 0, "opening settings must not probe the default RPC");
    if (wallet === "privateKey") {
      phase = "invalid";
      await input.fill("not-a-rpc");
      await page.getByRole("button", { name: "Save RPC", exact: true }).click();
      await page.getByText("Enter a valid HTTP(S) RPC URL.", { exact: true }).waitFor();
      assert.equal(captures.length, 0);
      await input.fill("http://public-rpc.example");
      await page.getByRole("button", { name: "Save RPC", exact: true }).click();
      await page.getByText("Use HTTPS for a public RPC, or HTTP for a local or private node.", { exact: true }).waitFor();
      assert.equal(captures.length, 0);
      await input.fill(`${origin}/wrong`);
      await page.getByRole("button", { name: "Save RPC", exact: true }).click();
      await page.getByText(/Ethereum mainnet requires chain ID 1/).waitFor();
      assert.notEqual((await activeRpc(page))?.rpcUrl, `${origin}/wrong`);
      await input.fill(`${origin}/offline`);
      await page.getByRole("button", { name: "Save RPC", exact: true }).click();
      await page.getByText("Could not connect to this RPC. Check the URL and try again.", { exact: true }).waitFor();
      assert.notEqual((await activeRpc(page))?.rpcUrl, `${origin}/offline`);
    }
    phase = "configure";
    await input.fill(rpcUrl);
    await page.screenshot({ path: path.join(output, `${wallet}-rpc-desktop.png`), fullPage: true });
    await page.setViewportSize({ width: 360, height: 780 });
    await page.screenshot({ path: path.join(output, `${wallet}-rpc-narrow.png`), fullPage: true });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
    await input.press("Enter");
    await page.getByRole("button", { name: "Create new wallet", exact: true }).waitFor();
    assert.equal((await activeRpc(page))?.rpcUrl, rpcUrl);
    await page.reload();
    await page.getByRole("button", { name: "Configure Ethereum RPC", exact: true }).click();
    await waitFor(async () => await page.getByLabel("RPC URL", { exact: true }).inputValue() === rpcUrl, "persisted onboarding RPC");
    await page.getByLabel("RPC URL", { exact: true }).fill(`${origin}/wrong`);
    await page.getByRole("button", { name: "Go back", exact: true }).click();
    assert.equal((await activeRpc(page))?.rpcUrl, rpcUrl, "cancelled edits are not saved");
    if (wallet === "privateKey" || wallet === "seedCreate") {
      phase = "import";
      await completeQaOnboarding(page, { wallet: wallet === "privateKey" ? "privateKey" : "seedPhrase", privateKey, password, bankrApiKey: "unused-fixture" });
    } else {
      await page.getByRole("button", { name: "Import or connect existing account", exact: true }).click();
      await page.getByRole("button", { name: "Seed Phrase", exact: true }).click();
      await page.getByPlaceholder("Enter your 12-word seed phrase separated by spaces").fill("test test test test test test test test test test test junk");
      phase = "seed-preview";
      await page.getByRole("button", { name: "Continue", exact: true }).click();
      await page.getByText("Select Addresses", { exact: true }).waitFor();
      await waitFor(() => captures.some((item) => item.wallet === wallet && item.phase === phase && item.method === "eth_call"), "seed-preview identity uses chosen RPC");
      await page.getByRole("button", { name: "Import 1 account", exact: true }).click();
      await page.getByLabel("Password", { exact: true }).fill(password);
      await page.getByLabel("Confirm password").fill(password);
      phase = "import";
      await page.getByRole("button", { name: "Create wallet", exact: true }).click();
      await page.getByRole("heading", { name: "Your wallet is ready" }).waitFor({ timeout: 40_000 });
    }
    assert.equal((await activeRpc(page))?.rpcUrl, rpcUrl, "initialization preserves the custom RPC");
    phase = "wallet";
    await page.goto(`chrome-extension://${id}/index.html`);
    const accounts = await page.evaluate(() => chrome.runtime.sendMessage({ type: "getAccounts" }));
    assert.ok(accounts.length > 0);
    const account = accounts[0];
    const balance = await page.evaluate(({ token, owner }) => chrome.runtime.sendMessage({ type: "getTokenBalanceWei", chainId: 1, tokenAddress: token, owner }), { token, owner: account.address });
    assert.equal(balance.success, true);
    assert.equal(balance.balance, "1000000000000000000");
    await waitFor(() => captures.some((item) => item.wallet === wallet && item.phase === "wallet" && item.method === "eth_getBalance" && String(item.params[0]).toLowerCase() === account.address.toLowerCase()), "wallet native balance uses chosen RPC");
    await page.reload();
    assert.equal((await activeRpc(page))?.rpcUrl, rpcUrl, "wallet reload preserves the RPC");
    assert.deepEqual(defaultAttempts, [], "no attempts to contact a built-in Ethereum provider");
    await context.close();
    contexts.splice(contexts.indexOf(context), 1);
  }
  await writeFile(path.join(output, "network.json"), JSON.stringify({ captures, defaultAttempts }, null, 2));
  console.log(JSON.stringify({ success: true, wallets: ["privateKey", "seedImport", "seedCreate"], rpcRequests: captures.length, defaultEthereumRequests: defaultAttempts.length, output }));
} finally {
  await mkdir(output, { recursive: true });
  await writeFile(path.join(output, "network.json"), JSON.stringify({ captures, defaultAttempts }, null, 2));
  await Promise.all(contexts.map((context) => context.close()));
  node.kill("SIGTERM");
  if (proxy.listening) await new Promise<void>((resolve) => proxy.close(() => resolve()));
  await Promise.all(profiles.map((profile) => rm(profile, { recursive: true, force: true })));
}
