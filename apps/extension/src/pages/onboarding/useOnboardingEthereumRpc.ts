import { useEffect, useRef, useState } from "react";
import { normalizeRpcUrl } from "@/lib/chains";
import type { NetworksInfo } from "@/types";
import { assertSecureRpcConfigurationUrl, probeRpcChainId } from "@/chrome/network/rpcClient";

/** Uses the same network repository as Settings, before account data exists. */
export function useOnboardingEthereumRpc(onSaved: () => void) {
  const [rpcUrl, setRpcUrl] = useState("");
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mounted = useRef(false);
  const saving = useRef(false);

  useEffect(() => {
    mounted.current = true;
    void chrome.runtime.sendMessage({ type: "ensureNetworksInfo" }).then((result) => {
      if (!mounted.current) return;
      const ethereum = Object.values((result?.networksInfo ?? {}) as NetworksInfo).find((entry) => entry.chainId === 1);
      if (!result?.success || !ethereum) throw new Error("Could not load Ethereum network settings. Go back and try again.");
      setRpcUrl(ethereum.rpcUrl);
    }).catch(() => {
      if (mounted.current) setError("Could not load Ethereum network settings. Go back and try again.");
    }).finally(() => { if (mounted.current) setIsLoading(false); });
    return () => { mounted.current = false; };
  }, []);

  const save = async () => {
    if (saving.current || isLoading) return;
    setError(null);
    const normalized = normalizeRpcUrl(rpcUrl);
    if (!normalized) { setError("Enter a valid HTTP(S) RPC URL."); return; }
    try { assertSecureRpcConfigurationUrl(normalized); }
    catch { setError("Use HTTPS for a public RPC, or HTTP for a local or private node."); return; }
    saving.current = true;
    setIsSaving(true);
    try {
      // Probe only the explicitly selected endpoint, never a default or fallback.
      const chainId = await probeRpcChainId(normalized, { allowPrivateWithoutOrigin: true });
      if (!mounted.current) return;
      if (chainId === null) { setError("Could not connect to this RPC. Check the URL and try again."); return; }
      if (chainId !== 1) { setError(`This RPC uses chain ID ${chainId}. Ethereum mainnet requires chain ID 1.`); return; }
      const current = await chrome.runtime.sendMessage({ type: "ensureNetworksInfo" });
      const ethereum = Object.entries((current?.networksInfo ?? {}) as NetworksInfo).find(([, entry]) => entry.chainId === 1);
      if (!mounted.current) return;
      if (!current?.success || !ethereum) throw new Error("Network settings unavailable");
      const [chainName] = ethereum;
      const result = await chrome.runtime.sendMessage({
        type: "updateNetwork", chainName, nextChainName: chainName,
        entry: { chainId: 1, rpcUrl: normalized },
      });
      if (!mounted.current) return;
      if (!result?.success) throw new Error("Network settings unavailable");
      onSaved();
    } catch {
      if (mounted.current) setError("Could not save the Ethereum RPC. Please try again.");
    } finally {
      saving.current = false;
      if (mounted.current) setIsSaving(false);
    }
  };

  return { rpcUrl, setRpcUrl: (value: string) => { setRpcUrl(value); setError(null); }, isLoading, isSaving, error, save };
}
