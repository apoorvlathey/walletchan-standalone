import { useState } from "react";
import { useCachedAvatarImage } from "./useCachedAvatarSrc";
import type { AvatarFetchMessageType } from "@/lib/avatarCacheClient";

/** Load fallback bytes only after primary fetch/decode or DOM loading fails. */
export function useSafeImageSources(
  primary: string | null | undefined,
  fallback: string | null | undefined,
  messageType: AvatarFetchMessageType = "cacheAvatarImage",
) {
  const key = JSON.stringify([primary, fallback, messageType]);
  const [failure, setFailure] = useState({ key, primary: false, fallback: false });
  const failed = failure.key === key ? failure : { key, primary: false, fallback: false };
  const image = useCachedAvatarImage(primary, messageType);
  const useFallback = !primary || failed.primary || image.status === "error";
  const backup = useCachedAvatarImage(
    useFallback && fallback !== primary ? fallback : undefined,
    messageType,
  );
  const selected = useFallback ? backup : image;
  const selectedFailed = useFallback ? failed.fallback : failed.primary;
  return {
    src: selected.status === "loaded" && !selectedFailed ? selected.src : null,
    onError: () => setFailure({ ...failed, [useFallback ? "fallback" : "primary"]: true }),
  };
}
