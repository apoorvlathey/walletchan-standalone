import { sanitizeTrustedRendererImageSrc } from "@/lib/remoteImagePolicy";

/** Connection review must not fetch an icon from a visited site or third party. */
export function localConnectionIcon(
  ...sources: (string | null | undefined)[]
): string | undefined {
  for (const source of sources) {
    if (!source || /^https?:/iu.test(source)) continue;
    const local = sanitizeTrustedRendererImageSrc(source);
    if (local) return local;
  }
  return undefined;
}
