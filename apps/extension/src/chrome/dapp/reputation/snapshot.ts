export const DATASETS = ["phishing", "directory"] as const;
export type Dataset = (typeof DATASETS)[number];
export const REFRESH_MS = { phishing: 300_000, directory: 43_200_000 } as const;
export const MAX_BYTES = {
  phishing: 8 * 1024 * 1024,
  directory: 4 * 1024 * 1024,
} as const;
interface Common {
  schemaVersion: 1;
  revision: string;
  fetchedAt: string;
}
export interface PhishingSnapshot extends Common {
  dataset: "phishing";
  config: {
    version: 2;
    tolerance: number;
    whitelist: string[];
    blacklist: string[];
    fuzzylist: string[];
  };
  customAllowlist: { hostname: string; allowAllSubdomains: boolean }[];
}
export interface DirectorySnapshot extends Common {
  dataset: "directory";
  protocols: { hostname: string; name: string; url: string }[];
  curatedDomains: { whitelist: string[]; blacklist: string[] };
}
export type Snapshot = PhishingSnapshot | DirectorySnapshot;
export interface CacheRecord {
  snapshot: Snapshot;
  etag: string | null;
  checkedAt: number;
  attemptedAt: number;
}

function object(value: unknown): Record<string, any> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, any>)
    : null;
}
export function hostname(value: unknown): value is string {
  if (
    typeof value !== "string" ||
    !value ||
    value.length > 253 ||
    /[\s:/?#@\\]/u.test(value)
  )
    return false;
  try {
    return (
      new URL(`https://${value}`).hostname.toLowerCase().replace(/\.$/u, "") ===
      value
    );
  } catch {
    return false;
  }
}
function hosts(value: unknown, limit = 300_000): value is string[] {
  return Array.isArray(value) && value.length <= limit && value.every(hostname);
}
function blockEntry(value: unknown): boolean {
  if (
    typeof value !== "string" ||
    !value ||
    value.length > 2048 ||
    /[\s:?#@\\]/u.test(value)
  )
    return false;
  try {
    const url = new URL(`https://${value}`);
    return (
      !!url.hostname &&
      !url.port &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash
    );
  } catch {
    return false;
  }
}
function phishing(row: Record<string, any>): boolean {
  const config = object(row.config);
  return (
    !!config &&
    config.version === 2 &&
    Number.isInteger(config.tolerance) &&
    config.tolerance >= 0 &&
    config.tolerance <= 3 &&
    hosts(config.whitelist) &&
    hosts(config.fuzzylist, 1000) &&
    Array.isArray(config.blacklist) &&
    config.blacklist.length > 0 &&
    config.blacklist.length <= 300_000 &&
    config.blacklist.every(blockEntry) &&
    Array.isArray(row.customAllowlist) &&
    row.customAllowlist.length <= 10_000 &&
    row.customAllowlist.every((entry: unknown) => {
      const parsed = object(entry);
      return (
        parsed &&
        hostname(parsed.hostname) &&
        typeof parsed.allowAllSubdomains === "boolean"
      );
    })
  );
}
function directory(row: Record<string, any>): boolean {
  const curated = object(row.curatedDomains);
  return (
    !!curated &&
    hosts(curated.whitelist, 50_000) &&
    hosts(curated.blacklist, 50_000) &&
    Array.isArray(row.protocols) &&
    row.protocols.length > 0 &&
    row.protocols.length <= 50_000 &&
    row.protocols.every((entry: unknown) => {
      const parsed = object(entry);
      if (
        !parsed ||
        !hostname(parsed.hostname) ||
        typeof parsed.name !== "string" ||
        !parsed.name.trim() ||
        parsed.name.length > 120 ||
        typeof parsed.url !== "string" ||
        parsed.url.length > 2048
      )
        return false;
      try {
        const url = new URL(parsed.url);
        return (
          ["http:", "https:"].includes(url.protocol) &&
          !url.username &&
          !url.password &&
          url.hostname === parsed.hostname
        );
      } catch {
        return false;
      }
    })
  );
}

export async function parseSnapshot(
  value: unknown,
  dataset: Dataset,
  now = Date.now(),
): Promise<Snapshot | null> {
  const row = object(value);
  if (
    !row ||
    row.schemaVersion !== 1 ||
    row.dataset !== dataset ||
    typeof row.revision !== "string" ||
    !/^[a-f0-9]{64}$/u.test(row.revision) ||
    typeof row.fetchedAt !== "string" ||
    !Number.isFinite(Date.parse(row.fetchedAt)) ||
    Date.parse(row.fetchedAt) > now + 300_000 ||
    !(dataset === "phishing" ? phishing(row) : directory(row))
  )
    return null;
  const data =
    dataset === "phishing"
      ? { config: row.config, customAllowlist: row.customAllowlist }
      : { protocols: row.protocols, curatedDomains: row.curatedDomains };
  const serialized = new TextEncoder().encode(JSON.stringify(data));
  if (serialized.byteLength > MAX_BYTES[dataset]) return null;
  const hash = await crypto.subtle.digest("SHA-256", serialized);
  const revision = [...new Uint8Array(hash)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return revision === row.revision ? (row as unknown as Snapshot) : null;
}

export async function parseCacheRecord(
  value: unknown,
  dataset: Dataset,
  now: number,
): Promise<CacheRecord | null> {
  const row = object(value);
  const snapshot = await parseSnapshot(row?.snapshot, dataset, now);
  if (!row || !snapshot) return null;
  const time = (value: unknown) =>
    typeof value === "number" &&
    Number.isFinite(value) &&
    value > 0 &&
    value <= now
      ? value
      : 0;
  return {
    snapshot,
    etag:
      typeof row.etag === "string" &&
      row.etag.length <= 256 &&
      !/[\r\n]/u.test(row.etag)
        ? row.etag
        : null,
    checkedAt: time(row.checkedAt),
    attemptedAt: time(row.attemptedAt),
  };
}
