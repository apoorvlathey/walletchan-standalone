import { getAddress, isAddress } from "viem";
import { ensIdentityKey, resolveIdentityLocally } from "@/lib/ensIdentityCache";
import type { IdentityResult } from "@/lib/ensIdentityRequest";
import { isTrustedWalletUiSender } from "../../trustedWalletUiSender";
import { createIdentityQueue } from "../../identity/resolutionQueue";

export function registerIdentityPorts(): void {
  const queue = createIdentityQueue<IdentityResult>();
  chrome.runtime.onConnect.addListener((port) => {
    if (port.name !== "account-identity") return;
    if (!isTrustedWalletUiSender(port.sender ?? {})) { port.disconnect(); return; }
    let subscribed = false;
    let connected = true;
    let release = () => {};
    const post = (message: unknown) => {
      if (!connected) return;
      try { port.postMessage(message); } catch { release(); }
    };
    port.onDisconnect.addListener(() => { connected = false; release(); });
    port.onMessage.addListener((message: unknown) => {
      if (subscribed || !message || typeof message !== "object") { port.disconnect(); return; }
      const { address, chainId, priority, force } = message as Record<string, unknown>;
      if (typeof address !== "string" || !isAddress(address, { strict: false }) ||
        typeof chainId !== "number" || !Number.isSafeInteger(chainId) || (chainId < 0 || chainId > 0x7fffffff) ||
        (priority !== 0 && priority !== 1) || typeof force !== "boolean") { port.disconnect(); return; }
      subscribed = true;
      release = queue.subscribe(ensIdentityKey(address, chainId), priority,
        (onName, needed) => resolveIdentityLocally(getAddress(address), chainId, { force, onName }, needed), {
          progress: (identity) => post({ type: "name", identity }),
          result: (identity) => post({ type: "result", identity }),
          error: () => post({ type: "error" }),
        });
    });
  });
}
