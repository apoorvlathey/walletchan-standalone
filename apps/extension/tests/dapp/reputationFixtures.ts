import { createHash } from "node:crypto";
import type {
  DirectorySnapshot,
  PhishingSnapshot,
} from "../../src/chrome/dapp/reputation/snapshot";

export const NOW = Date.parse("2026-11-30T08:00:00.000Z");
export function snapshots(fetchedAt = new Date(NOW).toISOString()) {
  const phishingData = {
    config: {
      version: 2 as const,
      tolerance: 1,
      whitelist: ["uniswap.org"],
      fuzzylist: ["uniswap.org"],
      blacklist: ["blocked.example", "blocked.trusted.example"],
    },
    customAllowlist: [
      { hostname: "trusted.example", allowAllSubdomains: true },
    ],
  };
  const directoryData = {
    protocols: [
      {
        hostname: "app.example.com",
        name: "Example",
        url: "https://app.example.com/",
      },
      {
        hostname: "blocked.example",
        name: "Blocked",
        url: "https://blocked.example/",
      },
    ],
    curatedDomains: {
      whitelist: ["curated.example", "github.com"],
      blacklist: ["curated-bad.example"],
    },
  };
  const revision = (data: object) =>
    createHash("sha256").update(JSON.stringify(data)).digest("hex");
  const phishing: PhishingSnapshot = {
    schemaVersion: 1,
    dataset: "phishing",
    fetchedAt,
    revision: revision(phishingData),
    ...phishingData,
  };
  const directory: DirectorySnapshot = {
    schemaVersion: 1,
    dataset: "directory",
    fetchedAt,
    revision: revision(directoryData),
    ...directoryData,
  };
  return { phishing, directory };
}
