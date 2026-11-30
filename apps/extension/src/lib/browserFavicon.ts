const MAX_FAVICON_PAGE_URL_CHARS = 2_048;

/** This validates a browser-cache key, never a remote fetch destination. */
export function isAllowedBrowserFaviconPageUrl(rawPageUrl: string): boolean {
  if (!rawPageUrl || rawPageUrl.length > MAX_FAVICON_PAGE_URL_CHARS) return false;
  try {
    const page = new URL(rawPageUrl);
    return ["http:", "https:"].includes(page.protocol) &&
      !!page.hostname && !page.username && !page.password;
  } catch {
    return false;
  }
}

export function buildBrowserFaviconUrl(
  rawPageUrl: string,
  extensionRoot?: string,
): string | undefined {
  if (!isAllowedBrowserFaviconPageUrl(rawPageUrl)) return undefined;
  const root = extensionRoot ?? (
    typeof chrome !== "undefined" && chrome.runtime?.getURL
      ? chrome.runtime.getURL("/") : undefined
  );
  if (!root || !root.startsWith("chrome-extension://")) return undefined;
  const page = new URL(rawPageUrl);
  const faviconUrl = new URL("_favicon/", root);
  faviconUrl.searchParams.set("pageUrl", page.href);
  faviconUrl.searchParams.set("size", "64");
  return faviconUrl.href;
}

/** A missing cache entry or unsupported browser uses the caller's letter icon. */
export function browserFaviconForHostname(hostname: string, _size = 64): string | undefined {
  if (!hostname || /[/?#@\\]/u.test(hostname)) return undefined;
  return buildBrowserFaviconUrl(`https://${hostname}/`);
}
