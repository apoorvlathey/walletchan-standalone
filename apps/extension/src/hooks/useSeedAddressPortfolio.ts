import { useEffect, useRef, useState } from "react";
import { fetchPortfolioSummary } from "@/chrome/portfolio/api";

export interface SeedPortfolioState { loading: boolean; value: number | null; error: boolean }

/** Explicit discovery is sequential; selection never fans out a seed's addresses. */
export function useSeedAddressPortfolio(addresses: string[], attempt = 0) {
  const [portfolio, setPortfolio] = useState(new Map<string, SeedPortfolioState>());
  const values = useRef(new Map<string, SeedPortfolioState>());
  const key = [...new Set(addresses.map((address) => address.toLowerCase()))].join(",");
  useEffect(() => {
    const controller = new AbortController();
    const update = (address: string, value: SeedPortfolioState) => {
      values.current.set(address, value);
      setPortfolio(new Map(values.current));
    };
    void (async () => {
      for (const address of key ? key.split(",") : []) {
        if (controller.signal.aborted) break;
        if (values.current.get(address)?.value != null) continue;
        const loading: SeedPortfolioState = { loading: true, value: null, error: false };
        update(address, loading);
        try {
          const result = await fetchPortfolioSummary(address, controller.signal);
          if (!controller.signal.aborted) update(address, { loading: false, value: result.totalValueUsd, error: false });
        } catch {
          if (!controller.signal.aborted) update(address, { loading: false, value: null, error: true });
        } finally {
          if (controller.signal.aborted && values.current.get(address) === loading) {
            update(address, { loading: false, value: null, error: false });
          }
        }
      }
    })();
    return () => controller.abort();
  }, [key, attempt]);
  return portfolio;
}
