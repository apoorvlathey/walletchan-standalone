import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { PhishingDetector } from "@metamask/phishing-controller";
import { HostnameMatcher } from "../../src/chrome/dapp/reputation/hostnameMatcher";
import { snapshots } from "./reputationFixtures";

function parity(
  config: ReturnType<typeof snapshots>["phishing"]["config"],
  urls: string[],
) {
  const expected = new PhishingDetector(config);
  const actual = new HostnameMatcher(config);
  for (const url of urls) {
    const reference = expected.check(url);
    const checked = actual.check(url);
    assert.deepEqual(
      { ...checked, match: checked.match },
      {
        result: reference.result,
        type: reference.type,
        match: reference.match,
      },
      url,
    );
  }
}

test("hostname matcher preserves pinned legacy precedence, suffix order, CIDs, punycode and fuzzy rules", () => {
  const config = snapshots().phishing.config;
  const cid = `b${"a".repeat(58)}`;
  config.blacklist.push(
    cid,
    "root.example",
    "child.root.example",
    "shared.example/path",
  );
  config.whitelist.push("allowed.blocked.example", "gateway.example");
  const urls = [
    "blocked.example",
    "child.blocked.example",
    "allowed.blocked.example",
    "child.root.example",
    "www.uniswap.com",
    "unlswap.org",
    "uniswap.org",
    "uniswap.notorg",
    "child.uniswap.org",
    "unknown.example",
    "xn--exmple-cua.com",
    "shared.example/path",
    "UPPER.EXAMPLE",
    "blocked.example.",
    `${cid}.gateway.example`,
  ].map((host) => `https://${host}`);
  parity(config, [...urls, "not a URL"]);
});

test("hostname matcher agrees with the backend for shipped lists and deterministic mutations", async () => {
  const { config } = JSON.parse(
    await readFile(
      new URL("../../public/reputation/phishing.json", import.meta.url),
      "utf8",
    ),
  );
  const urls = [
    ...config.whitelist,
    ...config.fuzzylist,
    ...config.blacklist.filter((_: string, i: number) => i % 1000 === 0),
  ]
    .filter((host: string) => !host.includes("/"))
    .flatMap((host: string) => [
      `https://${host}`,
      `https://child.${host}`,
      `https://${host}.`,
      `https://${host.slice(1)}`,
    ]);
  parity(config, urls);
});
