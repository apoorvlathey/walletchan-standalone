import type { PublicClient } from "viem";

import {
  erc1155Key,
  mergeErc1155Changes,
  type Erc1155Delta,
} from "./erc1155Transfers";
import { enrichReceivedNfts } from "./nftEnrichment";
import type { SimulationResult } from "./types";

export async function attachErc1155Changes(
  client: PublicClient,
  result: SimulationResult,
  deltas: Erc1155Delta[] = [],
): Promise<SimulationResult> {
  if (result.simulationFailed || deltas.length === 0) return result;
  const captured = new Set(
    result.tokenChanges
      .filter(
        (entry) =>
          entry.nft?.standard === "erc1155" && entry.nft.tokenId !== null,
      )
      .map((entry) => erc1155Key(entry.address, entry.nft!.tokenId!)),
  );
  const missing = deltas.filter(
    (entry) =>
      entry.delta !== 0n &&
      !captured.has(erc1155Key(entry.token, entry.tokenId)),
  );
  const metadata =
    missing.length === 0
      ? []
      : await enrichReceivedNfts(
          client,
          missing.map((entry) => ({
            token: entry.token,
            tokenId: entry.tokenId,
            amount: entry.delta < 0n ? -entry.delta : entry.delta,
            standard: 2,
            tokenUriRaw: "0x",
          })),
        ).catch(() => []);
  return {
    ...result,
    tokenChanges: mergeErc1155Changes(result.tokenChanges, deltas, metadata),
  };
}
