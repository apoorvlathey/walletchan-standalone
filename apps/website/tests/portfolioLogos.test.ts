import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server";
import { GET } from "../app/api/portfolio/route";
import { fillPortfolioLogos } from "../app/api/portfolio/logoFallback";
import { getTokenListData } from "../app/api/swap/token-list/tokenListData";
import type { PortfolioToken } from "../app/api/portfolio/providers/types";

const USDC = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
const LOGO = "https://assets.coingecko.com/usdc.png";
function token(chainId: number, contractAddress = USDC, logoUrl?: string): PortfolioToken {
  return { chainId, contractAddress, logoUrl, symbol: "USDC", name: "USD Coin", decimals: 6,
    balance: "255", balanceFormatted: "255", priceUsd: 1, valueUsd: 255 };
}

test("portfolio API enriches missing logos without altering balances, existing logos, totals, or summaries", async () => {
  const originalFetch = globalThis.fetch;
  const originalEnv = { ZERION_API_KEY: process.env.ZERION_API_KEY, SIM_API_KEY: process.env.SIM_API_KEY, ALCHEMY_API_KEY: process.env.ALCHEMY_API_KEY };
  process.env.ZERION_API_KEY = "";
  process.env.SIM_API_KEY = "";
  process.env.ALCHEMY_API_KEY = "test";
  let lists = 0;
  globalThis.fetch = (async (input) => {
    const url = String(input);
    if (url.includes("assets/tokens/by-address")) return Response.json({ data: { tokens: [
      { network: "base-mainnet", tokenAddress: USDC.toUpperCase().replace("0X", "0x"), tokenBalance: "0xf32fdc0", tokenMetadata: { decimals: 6, symbol: "USDC" }, tokenPrices: [{ currency: "usd", value: "1" }] },
      { network: "base-mainnet", tokenAddress: null, tokenBalance: "0x1", tokenMetadata: { decimals: 18 } },
    ] } });
    if (url.includes("tokens.coingecko.com")) {
      lists++;
      return Response.json({ tokens: [{ address: USDC, logoURI: LOGO }] });
    }
    return Response.json({ result: "0x0" });
  }) as typeof fetch;
  try {
    const summary = await GET(new NextRequest("https://localhost/api/portfolio?address=0x1111111111111111111111111111111111111111&summary=1"));
    assert.deepEqual(await summary.json(), { totalValueUsd: 255 });
    assert.equal(lists, 0, "summary does not fetch logos");
    const response = await GET(new NextRequest("https://localhost/api/portfolio?address=0x1111111111111111111111111111111111111111&refresh=1"));
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(body.tokens[0].logoUrl, LOGO);
    assert.equal(body.tokens[0].balance, "255");
    assert.equal(body.totalValueUsd, 255);
    assert.equal(body.tokenCount, 2);
    assert.equal(body.tokens[1].logoUrl, "https://walletchan.eth.sh/chainIcons/ethereum.svg");
    assert.equal(lists, 1);
    const existing = token(8453, USDC, "https://provider.example/logo.png");
    const wrongChain = token(137);
    const unsafe = token(137, "0x0000000000000000000000000000000000000001");
    globalThis.fetch = (async () => Response.json({ tokens: [{ address: unsafe.contractAddress, logoURI: "javascript:alert(1)" }] })) as typeof fetch;
    await fillPortfolioLogos([existing, wrongChain, unsafe]);
    assert.equal(existing.logoUrl, "https://provider.example/logo.png");
    assert.equal(wrongChain.logoUrl, undefined, "same address on another chain must not reuse Base's logo");
    assert.equal(unsafe.logoUrl, undefined);
  } finally {
    globalThis.fetch = originalFetch;
    for (const [key, value] of Object.entries(originalEnv)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
});

test("logo failures leave balances intact and unsupported chains make no requests", async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async () => { calls++; throw new Error("offline"); }) as typeof fetch;
  try {
    const assets = [token(10), token(123456), token(56, "native")];
    await fillPortfolioLogos(assets);
    assert.equal(calls, 1);
    assert.equal(assets[0].logoUrl, undefined);
    assert.equal(assets[0].balance, "255");
    assert.equal(assets[2].logoUrl, "https://walletchan.eth.sh/chainIcons/bnb.svg");
  } finally { globalThis.fetch = originalFetch; }
});

test("shared token lists deduplicate concurrent reads, cache results, and retain stale data on outage", async () => {
  const originalFetch = globalThis.fetch;
  const originalNow = Date.now;
  let now = originalNow();
  let calls = 0;
  globalThis.fetch = (async () => { calls++; return Response.json({ tokens: [{ address: USDC, logoURI: LOGO }] }); }) as typeof fetch;
  Date.now = () => now;
  try {
    const [first, second] = await Promise.all([getTokenListData(1), getTokenListData(1)]);
    assert.equal(calls, 1);
    assert.deepEqual(first, second);
    await getTokenListData(1);
    assert.equal(calls, 1);
    now += 3_600_001;
    globalThis.fetch = (async () => { throw new Error("offline"); }) as typeof fetch;
    const stale = await getTokenListData(1);
    assert.equal(stale.stale, true);
    assert.deepEqual(stale.data, first.data);
  } finally { globalThis.fetch = originalFetch; Date.now = originalNow; }
});
