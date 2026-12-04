import { getTokenListData } from "../swap/token-list/tokenListData";
import { PLATFORM_IDS } from "../swap/token-list/platformIds";
import type { DefiAsset, PortfolioToken } from "./providers/types";

const NATIVE_ICONS: Readonly<Record<number, string>> = {
  1: "ethereum", 10: "ethereum", 130: "ethereum", 8453: "ethereum",
  42161: "ethereum", 4326: "ethereum", 56: "bnb", 137: "polygon",
  143: "monad", 43114: "avalanche",
};
const ADDRESS_PATTERN = /^0x[a-fA-F0-9]{40}$/;
const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";

function isNative(address: string): boolean {
  return address === "native" || address.toLowerCase() === ZERO_ADDRESS;
}

function httpsLogo(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > 2048) return undefined;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password ? url.href : undefined;
  } catch {
    return undefined;
  }
}

/** Fill only missing logos on the bounded response; metadata never changes balances. */
export async function fillPortfolioLogos(assets: Array<PortfolioToken | DefiAsset>): Promise<void> {
  const missingByChain = new Map<number, Array<PortfolioToken | DefiAsset>>();
  for (const asset of assets) {
    if (asset.logoUrl) continue;
    if (isNative(asset.contractAddress)) {
      const icon = NATIVE_ICONS[asset.chainId];
      // Absolute URLs are required because this response also serves other sites.
      if (icon) asset.logoUrl = `https://walletchan.eth.sh/chainIcons/${icon}.svg`;
    } else if (PLATFORM_IDS[asset.chainId] && ADDRESS_PATTERN.test(asset.contractAddress)) {
      const chainAssets = missingByChain.get(asset.chainId) ?? [];
      chainAssets.push(asset);
      missingByChain.set(asset.chainId, chainAssets);
    }
  }
  await Promise.all(Array.from(missingByChain, async ([chainId, chainAssets]) => {
    try {
      const { data } = await getTokenListData(chainId);
      const logos = new Map(data.tokens.flatMap((token) => {
        const logo = httpsLogo(token.logoURI);
        return ADDRESS_PATTERN.test(token.address) && logo
          ? [[token.address.toLowerCase(), logo] as const] : [];
      }));
      for (const asset of chainAssets) {
        const logo = logos.get(asset.contractAddress.toLowerCase());
        if (logo) asset.logoUrl = logo;
      }
    } catch {
      // Optional metadata must never make a successful balance request fail.
    }
  }));
}
