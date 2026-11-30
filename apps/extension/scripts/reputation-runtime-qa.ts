import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type BrowserContext, type Page } from "@playwright/test";
import { REPUTATION_SNAPSHOT_URLS } from "../src/constants/externalUrls";

const app = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const profile = await mkdtemp(
  path.join(os.tmpdir(), "walletchan-reputation-qa-"),
);
const iconBytes = await readFile(path.join(app, "public/icons/icon128.png"));
let iconRequests = 0;
const site = createServer((request, response) => {
  if (request.url === "/dapp-icon.png") {
    iconRequests++;
    response.writeHead(200, {
      "content-type": "image/png",
      "cache-control": "public, max-age=86400",
    });
    response.end(iconBytes);
  } else {
    response.writeHead(200, { "content-type": "text/html" });
    response.end(
      '<!doctype html><title>Cached favicon fixture</title><link rel="icon" href="/dapp-icon.png">',
    );
  }
});
await new Promise<void>((resolve) => site.listen(0, "127.0.0.1", resolve));
const address = site.address();
assert.ok(address && typeof address !== "string");
const siteOrigin = `http://127.0.0.1:${address.port}`;
const assets = Object.fromEntries(
  await Promise.all(
    ["phishing", "directory"].map(
      async (dataset) =>
        [
          REPUTATION_SNAPSHOT_URLS[
            dataset as keyof typeof REPUTATION_SNAPSHOT_URLS
          ],
          await readFile(
            path.join(app, "public/reputation", `${dataset}.json`),
            "utf8",
          ),
        ] as const,
    ),
  ),
);
let context: BrowserContext | undefined;
async function message(page: Page, request: Record<string, unknown>) {
  return page.evaluate((value) => chrome.runtime.sendMessage(value), request);
}
async function ok(page: Page, request: Record<string, unknown>) {
  const response = await message(page, request);
  assert.equal(
    response?.success,
    true,
    `${request.type}: ${response?.error ?? "failed"}`,
  );
  return response;
}
try {
  context = await chromium.launchPersistentContext(profile, {
    channel: "chromium",
    headless: true,
    viewport: { width: 360, height: 720 },
    ignoreDefaultArgs: ["--disable-extensions"],
    args: [
      `--disable-extensions-except=${path.join(app, "build")}`,
      `--load-extension=${path.join(app, "build")}`,
    ],
  });
  const requests: string[] = [];
  context.on("request", (request) => {
    requests.push(request.url());
  });
  await context.route("https://**/*", async (route) => {
    const fixture = assets[route.request().url()];
    if (fixture)
      await route.fulfill({
        contentType: "application/json",
        body: fixture,
        headers: { etag: 'W/"qa-snapshot"' },
      });
    else await route.abort("blockedbyclient");
  });
  const worker =
    context.serviceWorkers()[0] ??
    (await context.waitForEvent("serviceworker"));
  const id = new URL(worker.url()).host;
  const page = await context.newPage();
  await page.goto(`chrome-extension://${id}/onboarding.html`);
  const begin = await ok(page, {
    type: "beginOnboardingInitialization",
    initializationId: crypto.randomUUID(),
  });
  await ok(page, {
    type: "initializeOnboardingCredential",
    initializationId: begin.initializationId,
    credential: "pk-only-mode",
    password: "reputation-qa-public-password",
  });
  await ok(page, {
    type: "addPrivateKeyAccount",
    privateKey: `0x${"11".repeat(32)}`,
    displayName: "Disposable reputation QA",
  });
  await ok(page, {
    type: "completeOnboardingInitialization",
    initializationId: begin.initializationId,
  });

  const phishing = JSON.parse(assets[REPUTATION_SNAPSHOT_URLS.phishing]);
  const blocked = phishing.config.blacklist.find((host: string) =>
    /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/u.test(host),
  );
  const pending = [
    {
      id: "qa-recognized",
      origin: "https://walletchan.com",
      hostname: "walletchan.com",
      timestamp: Date.now(),
    },
    {
      id: "qa-blocked",
      origin: `https://${blocked}`,
      hostname: blocked,
      timestamp: Date.now(),
    },
    {
      id: "qa-unknown",
      origin: "https://privacy-connection-check.invalid",
      hostname: "privacy-connection-check.invalid",
      favicon: "https://third-party-icon.invalid/favicon.png",
      timestamp: Date.now(),
    },
  ];
  await page.evaluate(
    async (value) =>
      chrome.storage.local.set({ pendingDappConnectionRequests: value }),
    pending,
  );
  const before = requests.length;
  for (const [requestId, expected] of [
    ["qa-recognized", "recognized"],
    ["qa-blocked", "danger"],
    ["qa-unknown", "unverified"],
  ]) {
    const started = performance.now();
    for (let i = 0; i < 3; i++) {
      const response = await ok(page, {
        type: "getDappConnectionReputation",
        requestId,
        hostname: "forged-host.invalid",
      });
      assert.equal(response.reputation.status, expected);
    }
    console.log(
      `${requestId}: ${expected}, three local checks in ${Math.round(performance.now() - started)}ms`,
    );
  }
  assert.equal(
    (
      await message(page, {
        type: "getDappConnectionReputation",
        requestId: "absent",
      })
    ).success,
    false,
  );
  await page.evaluate(
    async (value) =>
      chrome.storage.local.set({ pendingDappConnectionRequests: [value] }),
    pending[2],
  );
  await page.goto(`chrome-extension://${id}/index.html`);
  await page
    .getByRole("heading", { name: "Connect site", exact: true })
    .waitFor();
  await page.getByText("Site not listed", { exact: true }).waitFor();
  const siteIdentity = page.locator('section[aria-labelledby="dapp-connection-site"]');
  const assertLocalSiteIcon = async () => {
    const sources = await siteIdentity.locator("img").evaluateAll((images) =>
      images.map((image) => (image as HTMLImageElement).src),
    );
    assert.ok(sources.length <= 1);
    for (const source of sources) {
      const icon = new URL(source);
      assert.equal(icon.protocol, "chrome-extension:");
      assert.equal(icon.hostname, id);
      assert.equal(icon.pathname, "/_favicon/");
      assert.equal(icon.searchParams.get("pageUrl"), pending[2].origin + "/");
    }
  };
  // Chromium can return its own default PNG for an uncached origin. That is
  // still local; the supplied third-party icon must never reach the image.
  await assertLocalSiteIcon();
  assert.equal(await siteIdentity.getByText("P", { exact: true }).count(), 0);
  assert.ok(
    await page
      .getByRole("button", { name: "Connect", exact: true })
      .isEnabled(),
  );
  await page.screenshot({
    path: "/tmp/walletchan-local-reputation-connection.png",
  });
  await page.evaluate(async (value) => chrome.storage.local.set({ pendingDappConnectionRequests: [{ ...value, id: "qa-failed-icon", favicon: "data:image/png;base64,aW52YWxpZA==" }] }), pending[2]);
  await page.reload();
  await page.getByText("Site not listed", { exact: true }).waitFor();
  await assertLocalSiteIcon();
  assert.equal(await siteIdentity.getByText("P", { exact: true }).count(), 0);
  console.log("Missing and failed remote icons use only the local cache, with no letter placeholder.");
  await page.evaluate(
    async (value) =>
      chrome.storage.local.set({ pendingDappConnectionRequests: [value] }),
    pending[1],
  );
  await page.reload();
  await page.getByText("Reported phishing site", { exact: true }).waitFor();
  assert.equal(
    await page
      .getByRole("button", { name: "Connect anyway", exact: true })
      .isEnabled(),
    false,
  );
  await page
    .getByText(
      "I understand this site may be malicious and want to continue.",
      { exact: true },
    )
    .click();
  assert.equal(
    await page
      .getByRole("button", { name: "Connect anyway", exact: true })
      .isEnabled(),
    true,
  );
  console.log(
    "Known threat acknowledgement remains required before Connect is enabled.",
  );
  const dapp = await context.newPage();
  await dapp.goto(siteOrigin);
  const tab = await page.evaluate(async (origin) => {
    for (let attempt = 0; attempt < 100; attempt++) {
      const tabs = await chrome.tabs.query({});
      const tab = tabs.find((entry) => entry.url?.startsWith(origin));
      if (tab?.favIconUrl) return { id: tab.id, favicon: tab.favIconUrl };
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error("Chrome did not populate the tab favicon");
  }, siteOrigin);
  assert.equal(tab.favicon, `${siteOrigin}/dapp-icon.png`);
  const cachedPending = {
    id: "qa-browser-cached-icon",
    origin: siteOrigin,
    hostname: "127.0.0.1",
    tabId: tab.id,
    timestamp: Date.now(),
  };
  await page.evaluate(
    async (value) =>
      chrome.storage.local.set({ pendingDappConnectionRequests: [value] }),
    cachedPending,
  );
  const hits = iconRequests;
  const cached = await ok(page, {
    type: "getDappConnectionFavicon",
    requestId: cachedPending.id,
    pageUrl: "https://forged-host.invalid",
  });
  assert.ok(
    cached.favicon?.startsWith("data:image/png;base64,"),
    "cached Chrome icon missing",
  );
  await page.reload();
  await page.locator('img[src^="data:image/png;base64,"]').first().waitFor();
  await page.waitForFunction((src: string) => [...document.images].some((image) => image.src === src && image.complete && image.naturalWidth > 0), cached.favicon);
  await page.screenshot({ path: "/tmp/walletchan-cached-tab-favicon.png" });
  assert.equal(
    iconRequests,
    hits,
    "connection review re-fetched the site's favicon",
  );
  console.log(
    "Browser tab's cached favicon rendered; additional site icon requests: 0",
  );
  const egress = requests.slice(before).filter((url) => /^https?:/u.test(url));
  const forbidden = egress.filter((url) =>
    /privacy-connection-check|third-party-icon|forged-host|\/domain-reputation(?:$|\?)|search-core\.defillama|google\.com\/s2/u.test(
      url,
    ),
  );
  assert.deepEqual(
    forbidden,
    [],
    "connection review leaked domain/icon/search requests",
  );
  console.log(
    `Connection UI enabled with missing icon; forbidden connection egress: ${forbidden.length}`,
  );
  console.log(
    "Runtime reputation privacy checks passed (disposable profile, no transactions submitted).",
  );
} finally {
  await context?.close();
  await rm(profile, { recursive: true, force: true });
  await new Promise<void>((resolve) => site.close(() => resolve()));
}
