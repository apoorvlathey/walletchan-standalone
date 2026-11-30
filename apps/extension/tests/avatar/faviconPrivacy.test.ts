import assert from "node:assert/strict";
import test from "node:test";
import { isAllowedRemoteImageUrl } from "../../src/lib/remoteImagePolicy";
import { fetchAndCacheAvatarImage } from "../../src/chrome/avatar/coordinator";
import { buildBrowserFaviconUrl, browserFaviconForHostname } from "../../src/lib/browserFavicon";

test("legacy favicon-service URLs are rejected before cache lookup, fetch or redirect", async () => {
  for (const url of [
    "https://t1.gstatic.com/faviconV2?url=https%3A%2F%2Fapp.aave.com",
    "https://t2.gstatic.com/faviconV2/?url=https%3A%2F%2Fapp.uniswap.org",
    "https://www.google.com/s2/favicons?domain=wallet.example",
    "https://google.com/s2/favicons/?domain_url=https://wallet.example",
  ]) {
    assert.equal(isAllowedRemoteImageUrl(url), false, url);
    // No Chrome globals are installed: any cache/network access would throw.
    assert.equal(await fetchAndCacheAvatarImage(url), null);
  }
  assert.equal(isAllowedRemoteImageUrl("https://images.example/token.png"), true);
});

test("browser favicon lookup stays inside this extension and fails closed on Firefox", () => {
  const page = "https://app.aave.com/swap?secret=value#state";
  const cache = new URL(buildBrowserFaviconUrl(page, "chrome-extension://walletchan/")!);
  assert.equal(cache.origin, "null"); // URL's opaque extension origin; compare host/protocol explicitly.
  assert.equal(cache.protocol, "chrome-extension:");
  assert.equal(cache.host, "walletchan");
  assert.equal(cache.pathname, "/_favicon/");
  assert.equal(cache.searchParams.get("pageUrl"), page);
  assert.equal(buildBrowserFaviconUrl(page, "moz-extension://walletchan/"), undefined);
  for (const value of ["javascript:alert(1)", "file:///etc/passwd", "https://user:password@app.aave.com", "data:image/png;base64,AQ=="]) {
    assert.equal(buildBrowserFaviconUrl(value, "chrome-extension://walletchan/"), undefined);
  }
  assert.equal(browserFaviconForHostname("rpc.example/api-key?secret"), undefined);
});
