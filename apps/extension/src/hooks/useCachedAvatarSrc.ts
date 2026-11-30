import { useEffect, useMemo, useState } from "react";
import {
  getCachedAvatarDataUrlSync,
  getCachedAvatarDataUrl,
  requestAvatarImageFetch,
  subscribeAvatarCache,
  type AvatarFetchMessageType,
} from "@/lib/avatarCacheClient";
import {
  isAllowedRemoteImageUrl,
  sanitizeTrustedRendererImageSrc,
} from "@/lib/remoteImagePolicy";

// A truthy inert source prevents callers that use `cached || rawUrl` from
// falling back to an untrusted network URL before sanitization completes.
export const INERT_IMAGE_SRC =
  "data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=";

/**
 * Returns an image src for the given avatar URL, substituting a cached data
 * URL when one is available (loads instantly on reopen, no network request).
 * Uses an inert pixel while the background worker fetches + rasterizes it.
 * Safe to call with null/undefined — returns the same value unchanged.
 *
 * Security: the cached data URL is guaranteed to be a raster image that the
 * background re-encoded via createImageBitmap + OffscreenCanvas, so SVG/
 * polyglot payloads from a malicious avatar host can't reach the DOM.
 */
type CachedImage = {
  url: string | null | undefined;
  src: string | null | undefined;
  status: "idle" | "loading" | "loaded" | "error";
};

function initialImage(url: string | null | undefined): CachedImage {
  if (!url) return { url, src: url, status: "idle" };
  const local = sanitizeTrustedRendererImageSrc(url);
  if (local) return { url, src: local, status: "loaded" };
  if (isAllowedRemoteImageUrl(url)) {
    const cached = getCachedAvatarDataUrlSync(url);
    return { url, src: cached || INERT_IMAGE_SRC, status: cached ? "loaded" : "loading" };
  }
  return { url, src: INERT_IMAGE_SRC, status: "error" };
}

/** Exposes completion so fallbacks never race the primary image request. */
export function useCachedAvatarImage(
  url: string | null | undefined,
  fetchMessageType: AvatarFetchMessageType = "cacheAvatarImage",
): CachedImage {
  const [resolved, setResolved] = useState(() => initialImage(url));
  useEffect(() => {
    const initial = initialImage(url);
    setResolved(initial);
    if (!url || !isAllowedRemoteImageUrl(url)) return;
    let cancelled = false;
    const apply = (src: string | null) => {
      if (!cancelled) setResolved({ url, src: src || INERT_IMAGE_SRC, status: src ? "loaded" : "error" });
    };
    const unsubscribe = subscribeAvatarCache(() => {
      const cached = getCachedAvatarDataUrlSync(url);
      if (cached) apply(cached);
    });
    void (async () => {
      try {
        const cached = await getCachedAvatarDataUrl(url);
        if (cancelled) return;
        apply(cached || await requestAvatarImageFetch(url, fetchMessageType));
      } catch {
        apply(null);
      }
    })();
    return () => { cancelled = true; unsubscribe(); };
  }, [fetchMessageType, url]);
  // Never paint the previous site's image while a new source's effect starts.
  return resolved.url === url ? resolved : initialImage(url);
}

export function useCachedAvatarSrc(
  url: string | null | undefined,
  fetchMessageType: AvatarFetchMessageType = "cacheAvatarImage",
): string | null | undefined {
  return useCachedAvatarImage(url, fetchMessageType).src;
}

/**
 * Batched variant: accepts a list of URLs, returns a Map<url, dataUrl-or-url>
 * populated with cached data URLs when available. An inert pixel is used until
 * the background worker fills the cache. Useful when avatars are rendered inside
 * a list/callback where you can't call a hook per item.
 */
export function useCachedAvatarMap(
  urls: Array<string | null | undefined>,
): Map<string, string> {
  const [resolved, setResolved] = useState<Map<string, string>>(new Map());

  const allUrls = useMemo(() => {
    const set = new Set<string>();
    for (const u of urls) {
      if (u) set.add(u);
    }
    return Array.from(set);
  }, [urls]);

  const uniqueUrls = useMemo(
    () => allUrls.filter(isAllowedRemoteImageUrl),
    [allUrls],
  );

  const urlsKey = allUrls.join("|");

  const buildSyncMap = () => {
    const next = new Map<string, string>();
    for (const u of allUrls) {
      next.set(
        u,
        sanitizeTrustedRendererImageSrc(u) || INERT_IMAGE_SRC,
      );
    }
    for (const u of uniqueUrls) {
      next.set(u, INERT_IMAGE_SRC);
      const cached = getCachedAvatarDataUrlSync(u);
      if (cached) next.set(u, cached);
    }
    return next;
  };

  useEffect(() => {
    if (uniqueUrls.length === 0) {
      setResolved(buildSyncMap());
      return;
    }
    let cancelled = false;
    const unsubscribe = subscribeAvatarCache(() => {
      if (!cancelled) setResolved(buildSyncMap());
    });

    setResolved(buildSyncMap());

    (async () => {
      const next = new Map<string, string>();
      const toFetch: string[] = [];

      for (const u of uniqueUrls) {
        const cached = await getCachedAvatarDataUrl(u);
        if (cached) next.set(u, cached);
        else toFetch.push(u);
      }
      if (!cancelled) {
        const sync = buildSyncMap();
        for (const [url, src] of next) sync.set(url, src);
        setResolved(sync);
      }

      for (const u of toFetch) {
        const fetched = await requestAvatarImageFetch(u);
        if (cancelled) return;
        if (fetched) {
          setResolved((prev) => {
            const copy = new Map(prev);
            copy.set(u, fetched);
            return copy;
          });
        }
      }
    })();

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [urlsKey]); // eslint-disable-line react-hooks/exhaustive-deps

  return useMemo(() => {
    const merged = buildSyncMap();
    for (const [url, src] of resolved) merged.set(url, src);
    return merged;
  }, [resolved, urlsKey]); // eslint-disable-line react-hooks/exhaustive-deps
}
