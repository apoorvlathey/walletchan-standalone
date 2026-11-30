import assert from "node:assert/strict";
import test from "node:test";
import { createConnectionFaviconReader } from "../../src/chrome/dapp/connectionFavicon";

function fixture() {
  const png = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, 0]);
  const calls: string[] = [];
  const dependencies = {
    pending: async () => [
      {
        id: "request",
        origin: "https://app.example.com",
        hostname: "app.example.com",
        tabId: 12,
        timestamp: 1,
      },
    ],
    tab: async (_id: number) => ({
      url: "https://app.example.com/swap?token=example",
    }),
    runtimeUrl: (path: string) => `chrome-extension://walletchan${path}`,
    fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push(String(input));
      assert.equal(init?.credentials, "omit");
      assert.equal(init?.redirect, "error");
      return new Response(png, { headers: { "content-type": "image/png" } });
    },
  };
  return { dependencies, calls };
}

test("request-bound favicon lookup reads only Chrome's local processed cache", async () => {
  const h = fixture();
  const result = await createConnectionFaviconReader(h.dependencies)("request");
  assert.ok(result.favicon?.startsWith("data:image/png;base64,"));
  assert.equal(h.calls.length, 1);
  const url = new URL(h.calls[0]);
  assert.equal(url.origin, "null");
  assert.equal(url.protocol, "chrome-extension:");
  assert.equal(url.host, "walletchan");
  assert.equal(url.pathname, "/_favicon/");
  assert.equal(
    url.searchParams.get("pageUrl"),
    "https://app.example.com/swap?token=example",
  );
});

test("unknown requests, navigated tabs, unsupported browsers and closed tabs never fetch remote icons", async () => {
  const h = fixture();
  assert.deepEqual(
    await createConnectionFaviconReader(h.dependencies)("missing"),
    { success: false },
  );
  assert.deepEqual(
    await createConnectionFaviconReader({
      ...h.dependencies,
      tab: async () => ({ url: "https://other.example" }),
    })("request"),
    { success: true },
  );
  assert.deepEqual(
    await createConnectionFaviconReader({
      ...h.dependencies,
      tab: async () => {
        throw new Error("closed");
      },
    })("request"),
    { success: true },
  );
  assert.deepEqual(
    await createConnectionFaviconReader({
      ...h.dependencies,
      runtimeUrl: (path) => `moz-extension://walletchan${path}`,
    })("request"),
    { success: true },
  );
  assert.equal(h.calls.length, 0);
});

test("Chrome's headerless internal response is accepted only with a PNG signature", async () => {
  const h = fixture();
  const reader = createConnectionFaviconReader({
    ...h.dependencies,
    fetch: async () => new Response(Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10])),
  });
  assert.ok((await reader("request")).favicon?.startsWith("data:image/png;base64,"));
});

test("invalid/SVG/oversized browser responses fail quietly with no external fallback", async () => {
  for (const response of [
    new Response("<svg/>", { headers: { "content-type": "image/svg+xml" } }),
    new Response("not a PNG", { headers: { "content-type": "image/png" } }),
    new Response(new Uint8Array(128 * 1024 + 1), {
      headers: { "content-type": "image/png" },
    }),
  ]) {
    const h = fixture();
    const result = await createConnectionFaviconReader({
      ...h.dependencies,
      fetch: async () => response,
    })("request");
    assert.deepEqual(result, { success: true });
  }
});
