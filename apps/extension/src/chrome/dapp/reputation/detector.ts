import { HostnameMatcher } from "./hostnameMatcher";
import {
  combineDappReputation,
  type DappConnectionReputation,
  type MetaMaskReputationResult,
} from "../reputationModel";
import type {
  Snapshot,
  Dataset,
  PhishingSnapshot,
  DirectorySnapshot,
} from "./snapshot";

let loaded: PhishingSnapshot | undefined;
let detector: HostnameMatcher | undefined;
let directoryLoaded: DirectorySnapshot | undefined;
let directoryHosts = new Map<string, DirectorySnapshot["protocols"][number]>();
let curatedBlocked = new Set<string>();
let curatedAllowed = new Set<string>();
const SHARED_PLATFORMS = new Set([
  "github.com",
  "gitlab.com",
  "twitter.com",
  "x.com",
  "discord.com",
  "discord.gg",
  "telegram.org",
  "t.me",
  "reddit.com",
  "youtube.com",
  "medium.com",
  "instagram.com",
  "facebook.com",
  "google.com",
  "linkedin.com",
  "pinterest.com",
  "twitch.tv",
]);
const comparison = (value: string) =>
  value
    .toLowerCase()
    .replace(/\.$/u, "")
    .replace(/^www\./u, "");

export function checkLocalReputation(
  hostname: string,
  snapshots: Partial<Record<Dataset, Snapshot>>,
  now = Date.now(),
): DappConnectionReputation {
  const phishing =
    snapshots.phishing?.dataset === "phishing" ? snapshots.phishing : undefined;
  const directory =
    snapshots.directory?.dataset === "directory"
      ? snapshots.directory
      : undefined;
  let result: MetaMaskReputationResult | null = null;
  if (phishing) {
    if (phishing !== loaded) {
      detector = new HostnameMatcher(phishing.config);
      loaded = phishing;
    }
    const checked = detector!.check(`https://${hostname}`);
    const common = {
      snapshot: {
        version: 2,
        fetchedAt: phishing.fetchedAt,
        stale: now - Date.parse(phishing.fetchedAt) > 3_600_000,
      },
    };
    if (checked.result && checked.type === "fuzzy") {
      result = {
        outcome: "suspicious",
        matchType: "fuzzylist",
        matchedHostname: checked.match,
        ...common,
      };
    } else if (
      checked.result &&
      ["blacklist", "blocklist"].includes(checked.type)
    ) {
      result = {
        outcome: "blocked",
        matchType: "blocklist",
        matchedHostname: checked.match,
        ...common,
      };
    } else {
      const trusted = phishing.customAllowlist.find(
        (entry) =>
          hostname === entry.hostname ||
          (entry.allowAllSubdomains && hostname.endsWith(`.${entry.hostname}`)),
      );
      result = trusted
        ? {
            outcome: "trusted",
            matchType: "allowlist",
            matchedHostname: trusted.hostname,
            ...common,
          }
        : { outcome: "no_match", matchType: "none", ...common };
    }
  }
  if (directory !== directoryLoaded) {
    directoryLoaded = directory;
    directoryHosts = new Map(
      directory?.protocols.map((entry) => [
        comparison(entry.hostname),
        entry,
      ]) ?? [],
    );
    curatedBlocked = new Set(directory?.curatedDomains.blacklist ?? []);
    curatedAllowed = new Set(
      directory?.curatedDomains.whitelist.map(comparison) ?? [],
    );
  }
  const parts = hostname.toLowerCase().replace(/\.$/u, "").split(".");
  if (
    parts.some((_, index) => curatedBlocked.has(parts.slice(index).join(".")))
  ) {
    return { status: "danger", source: "defillama", matchedHostname: hostname };
  }
  const expected = comparison(hostname);
  const match = SHARED_PLATFORMS.has(expected)
    ? undefined
    : (directoryHosts.get(expected) ??
      (curatedAllowed.has(expected)
        ? { hostname, name: hostname, url: `https://${hostname}` }
        : undefined));
  // Curated domains include shared hosting platforms; do not invent protocol
  // identities or recognize all content hosted beneath those roots.
  return combineDappReputation(hostname, result, match ? [match] : null);
}
