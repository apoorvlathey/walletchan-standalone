import { withStorageLock } from "@/chrome/storage/lock";
import { getAddress, isAddress, type Address } from "viem";
import { resolveEnsIdentityForAccount } from "./ensBatchIdentity";
import { requestEnsIdentity, type IdentityRequestOptions } from "./ensIdentityRequest";
import { sanitizeResolvedName } from "./ensUtils";

// ============================================================================
// Types
// ============================================================================

export interface EnsIdentityCacheEntry {
  name: string | null;
  avatar: string | null;
  resolvedAt: number; // Date.now()
  /** A forward-resolved contact name was cached, but its avatar still needs lookup. */
  needsAvatar?: boolean;
  reverseVersion?: number;
}

export type EnsIdentityCache = Record<string, EnsIdentityCacheEntry>;

// ============================================================================
// Constants
// ============================================================================

export function ensIdentityKey(address: string, chainId = 1): string {
  return `${chainId}:${address.toLowerCase()}`;
}

const CACHE_KEY = "ensIdentityCache";
const CACHE_DURATION = 6 * 60 * 60 * 1000; // 6 hours

// ============================================================================
// Cache Utilities
// ============================================================================

export function isCacheValid(entry: EnsIdentityCacheEntry): boolean {
  return !entry.needsAvatar && Date.now() - entry.resolvedAt < CACHE_DURATION;
}

export async function getEnsIdentityCache(): Promise<EnsIdentityCache> {
  const result = await chrome.storage.local.get(CACHE_KEY);
  const raw = (result[CACHE_KEY] as EnsIdentityCache) || {};
  // Defense-in-depth: entries written before the unicode-sanitization patch may
  // still hold hazardous names. Re-sanitize on every read so legacy caches
  // can't bypass the new guard until the 6h TTL expires.
  for (const addr of Object.keys(raw)) {
    raw[addr] = { ...raw[addr], name: sanitizeResolvedName(raw[addr].name) };
    // Retry L2 misses cached before direct registrar fallback was available.
    if (!raw[addr].name && raw[addr].reverseVersion !== 2 && /^(10|8453|42161|59144|534352):/.test(addr)) {
      raw[addr].resolvedAt = 0;
    }
  }
  return raw;
}

async function saveEnsIdentityCache(entries: EnsIdentityCache): Promise<void> {
  await withStorageLock("local:ensIdentityCache", async () => {
    const cache = await getEnsIdentityCache();
    await chrome.storage.local.set({ [CACHE_KEY]: { ...cache, ...entries } });
  });
}

/** Background-only resolver; UI consumers subscribe through the worker. */
export async function resolveIdentityLocally(
  address: Address,
  chainId: number,
  options: IdentityRequestOptions = {},
  isNeeded: () => boolean = () => true,
): Promise<{ name: string | null; avatar: string | null }> {
  const key = ensIdentityKey(address, chainId);
  const cached = (await getEnsIdentityCache())[key];
  if (!options.force && cached && isCacheValid(cached)) return { name: cached.name, avatar: cached.avatar };
  if (!isNeeded()) throw new Error("Identity lookup cancelled");
  const hints = new Map<string, string>();
  if (cached?.needsAvatar && cached.name) hints.set(address.toLowerCase(), cached.name);
  const identity = await resolveEnsIdentityForAccount(address, hints, chainId, options.onName, isNeeded);
  if (isNeeded()) await saveEnsIdentityCache({ [key]: { ...identity, reverseVersion: 2, resolvedAt: Date.now() } });
  return identity;
}

export async function resolveAndCacheIdentity(address: string, chainId = 1, options: IdentityRequestOptions = {}) {
  if (!isAddress(address, { strict: false })) throw new Error("Invalid identity address");
  return requestEnsIdentity(getAddress(address), chainId, { ...options, force: options.force ?? true });
}

export async function resolveAndCacheIdentities(
  addresses: string[], chainId = 1, options: IdentityRequestOptions = {},
): Promise<Map<string, { name: string | null; avatar: string | null }>> {
  const unique = [...new Set(addresses.filter((address) => isAddress(address, { strict: false })).map((address) => address.toLowerCase()))];
  return new Map(await Promise.all(unique.map(async (address) => [
    address, await requestEnsIdentity(getAddress(address), chainId, options),
  ] as const)));
}

export async function cacheIdentityNameHint(address: string, name: string, chainId = 1): Promise<void> {
  const sanitizedName = sanitizeResolvedName(name.trim().toLowerCase());
  if (!isAddress(address, { strict: false }) || !sanitizedName) return;
  const lowerAddress = ensIdentityKey(getAddress(address), chainId);
  const cache = await getEnsIdentityCache();
  const existing = cache[lowerAddress];
  cache[lowerAddress] = {
    name: sanitizedName,
    avatar: existing?.name === sanitizedName ? existing.avatar : null,
    resolvedAt: Date.now(),
    needsAvatar: true,
  };
  await saveEnsIdentityCache({ [lowerAddress]: cache[lowerAddress] });
}
