import assert from "node:assert/strict";
import test from "node:test";
import { PORTFOLIO_CHAINS } from "../app/api/portfolio/chains";
import { alchemyProvider } from "../app/api/portfolio/providers/alchemy";

test("Alchemy raw hex balances retain native and ERC-20 holdings with their decimal precision", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => Response.json({ data: { tokens: [
    { network: "base-mainnet", tokenAddress: null, tokenBalance: "0x16345785d8a0000", tokenMetadata: { decimals: 18, symbol: "ETH" }, tokenPrices: [{ currency: "usd", value: "3000" }] },
    { network: "base-mainnet", tokenAddress: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913", tokenBalance: "0x2625a0", tokenMetadata: { decimals: 6, symbol: "USDC" }, tokenPrices: [{ currency: "eur", value: "0.9" }, { currency: "usd", value: "1" }] },
    { network: "base-mainnet", tokenAddress: "0x0000000000000000000000000000000000000001", tokenBalance: "0x0", tokenMetadata: { decimals: 18 } },
  ] } })) as typeof fetch;
  try {
    const result = await alchemyProvider.fetch("0x3a11e7c2ccd1af51c1edd664800af20d21ee5d34", [8453]);
    assert.equal(result.tokens.length, 2);
    assert.equal(result.tokens[0].balance, "0.1");
    assert.equal(result.tokens[0].valueUsd, 300);
    assert.equal(result.tokens[1].balance, "2.5");
    assert.equal(result.tokens[1].valueUsd, 2.5);
  } finally { globalThis.fetch = originalFetch; }
});
test("malformed Alchemy balance data fails instead of reporting empty holdings", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => Response.json({ data: { tokens: [{ network: "base-mainnet", tokenBalance: "bad-data", tokenMetadata: { decimals: 18 } }] } })) as typeof fetch;
  try {
    await assert.rejects(alchemyProvider.fetch("0x1111111111111111111111111111111111111111", [8453]), /invalid token balance/);
  } finally { globalThis.fetch = originalFetch; }
});

test("native holdings without provider metadata use each network's native currency", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => Response.json({ data: { tokens: [
    ...PORTFOLIO_CHAINS.map((chain, index) => ({
      network: chain.alchemyNetwork,
      tokenAddress: [null, "0x0000000000000000000000000000000000000000", "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee"][index % 3],
      tokenBalance: "0x16345785d8a0000",
      tokenMetadata: { name: null, symbol: null, decimals: null },
    })),
    { network: "base-mainnet", tokenAddress: "0x0000000000000000000000000000000000000001", tokenBalance: "0x1" },
  ] } })) as typeof fetch;
  try {
    const result = await alchemyProvider.fetch("0x1111111111111111111111111111111111111111", PORTFOLIO_CHAINS.map((chain) => chain.chainId));
    for (const [index, chain] of PORTFOLIO_CHAINS.entries()) {
      const token = result.tokens[index];
      assert.equal(token.symbol, chain.nativeCurrency.symbol);
      assert.equal(token.name, chain.nativeCurrency.name);
      assert.equal(token.decimals, chain.nativeCurrency.decimals);
      assert.equal(token.contractAddress, "native");
      assert.equal(token.balance, "0.1");
    }
    assert.equal(result.tokens.at(-1)?.symbol, "???", "unknown ERC-20 must not inherit ETH metadata");
  } finally { globalThis.fetch = originalFetch; }
});

test("all Alchemy pages retain later USDC and unpriced balances with the requested cache policy", async () => {
  const originalFetch = globalThis.fetch;
  const address = "0xab7def16d63c49422bd8692e118ab780eb5410e6";
  try {
    for (const forceRefresh of [false, true]) {
      const bodies: Record<string, unknown>[] = [];
      globalThis.fetch = (async (_input, init) => {
        const body = JSON.parse(String(init?.body));
        bodies.push(body);
        const request = init as RequestInit & { next?: { revalidate: number } };
        assert.equal(request.cache, forceRefresh ? "no-store" : undefined);
        assert.equal(request.next?.revalidate, forceRefresh ? undefined : 60);
        if (!body.pageKey) return Response.json({ data: { tokens: Array.from({ length: 100 }, () => ({
          network: "base-mainnet", tokenAddress: "0x0000000000000000000000000000000000000001", tokenBalance: "0x0",
        })), pageKey: "second" } });
        if (body.pageKey === "second") return Response.json({ data: { tokens: [{
          network: "base-mainnet", tokenAddress: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913", tokenBalance: "0xf32fdc0",
          tokenMetadata: { decimals: 6, symbol: "USDC" }, tokenPrices: [{ currency: "usd", value: "1" }],
        }], pageKey: "third" } });
        return Response.json({ data: { tokens: [{
          network: "base-mainnet", tokenAddress: "0x0000000000000000000000000000000000000002", tokenBalance: "0x1",
          tokenMetadata: { decimals: 0, symbol: "UNPRICED" },
        }], pageKey: null } });
      }) as typeof fetch;
      const result = await alchemyProvider.fetch(address, [8453], { forceRefresh });
      assert.deepEqual(result.tokens.map((t) => [t.symbol, t.balance, t.valueUsd]), [["USDC", "255", 255], ["UNPRICED", "1", 0]]);
      assert.deepEqual(bodies.map((body) => body.pageKey), [undefined, "second", "third"]);
      for (const { pageKey, ...body } of bodies) assert.deepEqual(body, bodies[0]);
    }
  } finally { globalThis.fetch = originalFetch; }
});

test("free-tier retry keeps its network selection on later pages", async () => {
  const originalFetch = globalThis.fetch;
  const bodies: Array<{ addresses: Array<{ networks: string[] }>; pageKey?: string }> = [];
  globalThis.fetch = (async (_input, init) => {
    const body = JSON.parse(String(init?.body));
    bodies.push(body);
    if (bodies.length === 1) return new Response(null, { status: 403 });
    return Response.json({ data: { tokens: [], pageKey: body.pageKey ? null : "next" } });
  }) as typeof fetch;
  try {
    await alchemyProvider.fetch("0x1111111111111111111111111111111111111111", [8453, 130]);
    assert.deepEqual(bodies.map((b) => b.addresses[0].networks), [["base-mainnet", "unichain-mainnet"], ["base-mainnet"], ["base-mainnet"]]);
    assert.equal(bodies[2].pageKey, "next");
  } finally { globalThis.fetch = originalFetch; }
});

test("later-page failures and cursor cycles reject instead of returning partial balances", async () => {
  const originalFetch = globalThis.fetch;
  try {
    for (const failure of ["http", "cycle", "malformed"] as const) {
      let calls = 0;
      globalThis.fetch = (async () => {
        calls += 1;
        if (calls > 1 && failure === "http") return new Response(null, { status: 503 });
        if (calls > 1 && failure === "malformed") return Response.json({ data: {} });
        return Response.json({ data: { tokens: [], pageKey: "same-cursor" } });
      }) as typeof fetch;
      await assert.rejects(alchemyProvider.fetch("0x1111111111111111111111111111111111111111", [8453, 130]),
        failure === "http" ? /Alchemy 503/ : failure === "cycle" ? /repeated page key/ : /invalid token data/);
      assert.equal(calls, 2, "later-page errors must not restart against a reduced network set");
    }
  } finally { globalThis.fetch = originalFetch; }
});

test("Alchemy pagination limits fail explicitly instead of silently truncating", async () => {
  const originalFetch = globalThis.fetch;
  try {
    let calls = 0;
    globalThis.fetch = (async () => Response.json({ data: { tokens: [], pageKey: `page-${++calls}` } })) as typeof fetch;
    await assert.rejects(alchemyProvider.fetch("0x1111111111111111111111111111111111111111", [8453]), /exceeded page limit/);
    assert.equal(calls, 200);
    globalThis.fetch = (async () => Response.json({ data: { tokens: Array(20_001).fill({}) } })) as typeof fetch;
    await assert.rejects(alchemyProvider.fetch("0x1111111111111111111111111111111111111111", [8453]), /exceeded entry limit/);
  } finally { globalThis.fetch = originalFetch; }
});
