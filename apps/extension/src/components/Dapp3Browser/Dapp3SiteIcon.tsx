import { useSafeImageSources } from "@/hooks/useSafeImageSources";

interface Dapp3SiteIconProps {
  src?: string | null;
  fallbackSrc?: string | null;
  label: string;
}

export default function Dapp3SiteIcon({
  src,
  fallbackSrc,
  label,
}: Dapp3SiteIconProps) {
  const { src: resolvedSrc, onError } = useSafeImageSources(src, fallbackSrc, "ens-cache-browser-image");
  const showImage = !!resolvedSrc;

  return (
    <span
      className={`site-icon${showImage ? " site-icon--image" : ""}`}
      aria-hidden="true"
    >
      {showImage ? (
        <img
          className="site-favicon"
          src={resolvedSrc || undefined}
          alt=""
          onError={onError}
        />
      ) : (
        <span className="site-letter">
          {label.slice(0, 1).toUpperCase() || "@"}
        </span>
      )}
    </span>
  );
}
