import { PLATFORM_IDS } from "./platformIds";

/** In-memory cache: chainId → { data, fetchedAt } */
const cache = new Map<
  number,
  { data: TokenListResponse; fetchedAt: number }
>();
const CACHE_TTL = 60 * 60 * 1000; // 1 hour

interface CoinGeckoToken {
  chainId: number;
  address: string;
  name: string;
  symbol: string;
  decimals: number;
  logoURI: string;
}

export interface TokenListResponse {
  tokens: Array<{
    address: string;
    name: string;
    symbol: string;
    decimals: number;
    logoURI: string;
  }>;
  chainId: number;
  updatedAt: string;
}

const inflight = new Map<number, Promise<{ data: TokenListResponse; stale: boolean }>>();

/** Shared server-side token lists for swap discovery and portfolio logos. */
export async function getTokenListData(
  chainId: number,
): Promise<{ data: TokenListResponse; stale: boolean }> {
  const platformId = PLATFORM_IDS[chainId];
  if (!platformId) throw new Error("Unsupported token-list chain");
  const cached = cache.get(chainId);
  if (cached && Date.now() - cached.fetchedAt < CACHE_TTL) {
    return { data: cached.data, stale: false };
  }
  const pending = inflight.get(chainId);
  if (pending) return pending;
  const promise = (async () => {
    try {
      const response = await fetch(`https://tokens.coingecko.com/${platformId}/all.json`, {
        signal: AbortSignal.timeout(5_000),
        next: { revalidate: 3600 },
      });
      if (!response.ok) throw new Error(`CoinGecko API error: ${response.status}`);
      const raw = await response.json();
      if (!Array.isArray(raw.tokens)) throw new Error("Invalid token list");
      const tokens: CoinGeckoToken[] = raw.tokens;
      const data: TokenListResponse = {
        tokens: tokens.map((t) => ({
          address: t.address, name: t.name, symbol: t.symbol,
          decimals: t.decimals, logoURI: t.logoURI,
        })),
        chainId,
        updatedAt: new Date().toISOString(),
      };
      cache.set(chainId, { data, fetchedAt: Date.now() });
      return { data, stale: false };
    } catch (error) {
      if (cached) return { data: cached.data, stale: true };
      throw error;
    } finally {
      inflight.delete(chainId);
    }
  })();
  inflight.set(chainId, promise);
  return promise;
}
