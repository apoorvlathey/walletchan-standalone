import { normalizeLookupHostname } from "../validation.js";

export const DIRECTORY_REFRESH_MS = 12 * 60 * 60 * 1_000;
export const PROTOCOLS_URL = "https://api.llama.fi/protocols";
export const CURATED_DOMAINS_URL =
  "https://raw.githubusercontent.com/DefiLlama/url-directory/master/domains.json";
const MAX_ENTRIES = 50_000;

export interface DirectoryEntry {
  hostname: string;
  name: string;
  url: string;
}

export interface DirectorySnapshot {
  schemaVersion: 1;
  fetchedAt: string;
  protocols: DirectoryEntry[];
  curatedDomains: { whitelist: string[]; blacklist: string[] };
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function protocol(value: unknown): DirectoryEntry | null {
  const row = record(value);
  if (
    !row ||
    typeof row.name !== "string" ||
    !row.name.trim() ||
    row.name.length > 120 ||
    typeof row.url !== "string" ||
    row.url.length > 2_048
  ) {
    return null;
  }
  try {
    const url = new URL(row.url);
    const hostname = normalizeLookupHostname(url.hostname);
    if (
      !hostname ||
      !["https:", "http:"].includes(url.protocol) ||
      url.username ||
      url.password ||
      (url.port && url.port !== "443" && url.port !== "80")
    ) {
      return null;
    }
    return { hostname, name: row.name.trim(), url: url.href };
  } catch {
    return null;
  }
}

export function normalizeProtocols(value: unknown): DirectoryEntry[] {
  if (
    !Array.isArray(value) ||
    value.length === 0 ||
    value.length > MAX_ENTRIES ||
    value.some((row) => record(row) === null)
  ) {
    throw new Error("Invalid protocol list");
  }
  const entries = new Map<string, DirectoryEntry>();
  for (const raw of value) {
    const row = record(raw)!;
    if (row.deadFrom || row.deadUrl) continue;
    const entry = protocol(row);
    // Upstream includes missing/malformed websites; do not recognize those rows.
    if (entry)
      entries.set(`${entry.hostname}\n${entry.name}\n${entry.url}`, entry);
  }
  if (!entries.size)
    throw new Error("Protocol list contains no valid live URLs");
  return [...entries.values()].sort(
    (a, b) =>
      a.hostname.localeCompare(b.hostname) ||
      a.name.localeCompare(b.name) ||
      a.url.localeCompare(b.url),
  );
}

export function normalizeCuratedDomains(
  value: unknown,
): DirectorySnapshot["curatedDomains"] {
  const row = record(value);
  const parse = (list: unknown): string[] => {
    if (!Array.isArray(list) || list.length > MAX_ENTRIES)
      throw new Error("Invalid domain list");
    const domains = list.map(normalizeLookupHostname);
    if (domains.some((domain) => domain === null))
      throw new Error("Invalid curated domain");
    return [...new Set(domains as string[])].sort();
  };
  const whitelist = parse(row?.whitelist);
  const blacklist = parse(row?.blacklist);
  if (!whitelist.length) throw new Error("Empty curated allowlist");
  return { whitelist, blacklist };
}

export function parseDirectorySnapshot(
  value: unknown,
): DirectorySnapshot | null {
  const row = record(value);
  if (
    row?.schemaVersion !== 1 ||
    typeof row.fetchedAt !== "string" ||
    !Number.isFinite(Date.parse(row.fetchedAt)) ||
    !Array.isArray(row.protocols) ||
    row.protocols.length === 0 ||
    row.protocols.length > MAX_ENTRIES
  )
    return null;
  const entries = row.protocols.map((entry) => {
    const parsed = protocol(entry);
    return parsed && record(entry)?.hostname === parsed.hostname
      ? parsed
      : null;
  });
  if (entries.some((entry) => entry === null)) return null;
  try {
    return {
      schemaVersion: 1,
      fetchedAt: row.fetchedAt,
      protocols: entries as DirectoryEntry[],
      curatedDomains: normalizeCuratedDomains(row.curatedDomains),
    };
  } catch {
    return null;
  }
}
