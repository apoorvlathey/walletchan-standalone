/** One trusted-UI subscription per identity; disconnect cancels queued work. */
export interface IdentityResult { name: string | null; avatar: string | null }
export interface IdentityRequestOptions {
  signal?: AbortSignal;
  priority?: number;
  force?: boolean;
  onName?: (identity: IdentityResult) => void;
}

export function requestEnsIdentity(address: string, chainId: number, options: IdentityRequestOptions = {}): Promise<IdentityResult> {
  return new Promise((resolve, reject) => {
    if (options.signal?.aborted) return reject(new DOMException("Cancelled", "AbortError"));
    const port = chrome.runtime.connect({ name: "account-identity" });
    let done = false;
    const finish = (result?: IdentityResult, error?: Error) => {
      if (done) return;
      done = true;
      options.signal?.removeEventListener("abort", abort);
      port.disconnect();
      if (error) reject(error);
      else resolve(result!);
    };
    const abort = () => finish(undefined, new DOMException("Cancelled", "AbortError"));
    options.signal?.addEventListener("abort", abort, { once: true });
    port.onMessage.addListener((message) => {
      if (message.type === "name") options.onName?.(message.identity);
      if (message.type === "result") finish(message.identity);
      if (message.type === "error") finish(undefined, new Error("Identity lookup unavailable"));
    });
    port.onDisconnect.addListener(() => {
      // Read lastError to consume Chrome's disconnected-port diagnostic.
      void chrome.runtime.lastError;
      finish(undefined, new Error("Identity worker disconnected"));
    });
    try {
      port.postMessage({ address, chainId, force: options.force === true, priority: options.priority === 0 ? 0 : 1 });
    } catch {
      finish(undefined, new Error("Identity worker disconnected"));
    }
  });
}
