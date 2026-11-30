import { getPendingDappConnectionRequests } from "../requests/dappPermissionStorage";
import type { PendingDappConnectionRequest } from "../requests/dappPermissionStorage";

/** Read only Chrome's processed favicon cache for the live, requesting tab. */
export function createConnectionFaviconReader(dependencies: {
  pending: () => Promise<PendingDappConnectionRequest[]>;
  tab: (id: number) => Promise<{ url?: string }>;
  runtimeUrl: (path: string) => string;
  fetch: typeof fetch;
}) {
  return async (
    requestId: unknown,
  ): Promise<{ success: boolean; favicon?: string }> => {
    if (typeof requestId !== "string" || !requestId || requestId.length > 256)
      return { success: false };
    const request = (await dependencies.pending()).find(
      (entry) => entry.id === requestId,
    );
    if (!request) return { success: false };
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1500);
    try {
      if (!Number.isSafeInteger(request.tabId) || request.tabId! < 0)
        return { success: true };
      const tab = await dependencies.tab(request.tabId!);
      const page = new URL(tab.url ?? "");
      if (
        !["http:", "https:"].includes(page.protocol) ||
        page.username ||
        page.password ||
        page.origin !== request.origin
      )
        return { success: true };
      const url = new URL(dependencies.runtimeUrl("/_favicon/"));
      // Firefox has no Chromium favicon cache endpoint. Never fetch its remote icon URL instead.
      if (url.protocol !== "chrome-extension:") return { success: true };
      url.searchParams.set("pageUrl", page.href);
      url.searchParams.set("size", "64");
      const response = await dependencies.fetch(url.href, {
        credentials: "omit",
        referrerPolicy: "no-referrer",
        redirect: "error",
        signal: controller.signal,
      });
      // Chrome's internal resource may omit Content-Type; require the PNG byte
      // signature below even when its MIME header is absent.
      const contentType = response.headers.get("content-type");
      if (!response.ok || (contentType && !contentType.startsWith("image/png")) || !response.body)
        return { success: true };
      const reader = response.body.getReader();
      const chunks: Uint8Array[] = [];
      let length = 0;
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          length += value.byteLength;
          if (length > 128 * 1024) {
            await reader.cancel();
            return { success: true };
          }
          chunks.push(value);
        }
      } finally {
        reader.releaseLock();
      }
      const bytes = new Uint8Array(length);
      let offset = 0;
      for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.length;
      }
      if (
        ![137, 80, 78, 71, 13, 10, 26, 10].every(
          (byte, index) => bytes[index] === byte,
        )
      )
        return { success: true };
      let binary = "";
      for (let index = 0; index < bytes.length; index += 16384)
        binary += String.fromCharCode(...bytes.subarray(index, index + 16384));
      return {
        success: true,
        favicon: `data:image/png;base64,${btoa(binary)}`,
      };
    } catch {
      return { success: true };
    } finally {
      clearTimeout(timer);
      controller.abort();
    }
  };
}

export const getDappConnectionFavicon = createConnectionFaviconReader({
  pending: getPendingDappConnectionRequests,
  tab: (id) => chrome.tabs.get(id),
  runtimeUrl: (path) => chrome.runtime.getURL(path),
  fetch: (...args) => fetch(...args),
});
