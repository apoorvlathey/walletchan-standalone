import { useEffect, useMemo, useRef, useState } from "react";
import { parseInteroperableName, InteroperableNameError, type InteroperableName } from "@/lib/interoperableNames";
import { resolveInteroperableAddress, resolveInteroperableChain } from "@/lib/erc7828Resolution";

interface Resolution {
  key: string; chainId: number | null; address: string | null; error: string | null; isResolving: boolean;
}

/** Send-only opt-in. Results remain bound to the complete qualified input. */
export function useInteroperableRecipient(input: string, enabled: boolean) {
  const active = enabled && input.includes("@");
  const key = active ? input : "";
  const epoch = useRef({ input: key, value: 0 });
  if (epoch.current.input !== key) epoch.current = { input: key, value: epoch.current.value + 1 };
  const requestKey = `${epoch.current.value}:${key}`;
  const parsed = useMemo((): { value: InteroperableName | null; error: string | null } => {
    if (!key) return { value: null, error: null };
    try { return { value: parseInteroperableName(key), error: null }; }
    catch (error) { return { value: null, error: error instanceof Error ? error.message : "Invalid chain-specific recipient." }; }
  }, [key]);
  const [resolution, setResolution] = useState<Resolution>({ key: "", chainId: null, address: null, error: null, isResolving: false });
  useEffect(() => {
    if (!parsed.value) return;
    let cancelled = false;
    let chainId: number | null = null;
    setResolution({ key: requestKey, chainId, address: null, error: null, isResolving: true });
    const timer = setTimeout(() => {
      void (async () => {
        try {
          chainId = await resolveInteroperableChain(parsed.value!);
          if (cancelled) return;
          setResolution({ key: requestKey, chainId, address: null, error: null, isResolving: true });
          const address = await resolveInteroperableAddress(parsed.value!, chainId);
          if (!cancelled) setResolution({ key: requestKey, chainId, address, error: null, isResolving: false });
        } catch (error) {
          if (cancelled) return;
          // Only expose our fixed validation errors, never a provider's URL or response text.
          const safeError = error instanceof InteroperableNameError
            ? error.message : "Could not resolve this recipient. Check the chain label and your Ethereum RPC.";
          setResolution({ key: requestKey, chainId, address: null, error: safeError, isResolving: false });
        }
      })();
    }, 350);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [requestKey, parsed]);
  const current = resolution.key === requestKey;
  return {
    active, parsed: parsed.value,
    chainId: active && current ? resolution.chainId : null,
    address: active && current && !parsed.error ? resolution.address : null,
    error: parsed.error ?? (active && current ? resolution.error : null),
    isResolving: active && !!parsed.value && (!current || resolution.isResolving),
  };
}
