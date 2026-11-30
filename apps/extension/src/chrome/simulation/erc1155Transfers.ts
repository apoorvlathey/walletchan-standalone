import { decodeAbiParameters, type Address } from "viem";

import { MAX_SIMULATION_NFT_CHANGES } from "./constants";
import type { AssetChange } from "./types";

const SINGLE =
  "0xc3d58168c5ae7397731d063d5bbf3d657854427343f4c083240f7aacaa2d0f62";
const BATCH =
  "0x4a39dc06d4c0dbc64b70af90fd698a233a518aa5d07e595d983b8c0526c8f7fb";
const ADDRESS_TOPIC = /^0x0{24}[a-f0-9]{40}$/i;
const MAX_LOG_DATA_LENGTH = 2 + (4 + 2 * MAX_SIMULATION_NFT_CHANGES) * 64;

export interface Erc1155Delta {
  token: Address;
  tokenId: bigint;
  delta: bigint;
}

function object(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export function erc1155Key(token: string, tokenId: string | bigint): string {
  return `${token.toLowerCase()}:${tokenId}`;
}

/** Net successful-execution logs by contract AND token ID, including zero nets. */
export function parseErc1155Transfers(
  logs: unknown[],
  owner: string,
): Erc1155Delta[] {
  const changes = new Map<string, Erc1155Delta>();
  for (const raw of logs) {
    const log = object(raw);
    if (
      !log ||
      typeof log.address !== "string" ||
      !/^0x[a-f0-9]{40}$/i.test(log.address) ||
      !Array.isArray(log.topics) ||
      log.topics.length !== 4 ||
      typeof log.data !== "string" ||
      log.data.length > MAX_LOG_DATA_LENGTH ||
      !/^0x(?:[a-f0-9]{2})*$/i.test(log.data)
    )
      continue;
    const topics = log.topics;
    if (
      !topics.every(
        (topic) => typeof topic === "string" && /^0x[a-f0-9]{64}$/i.test(topic),
      ) ||
      !ADDRESS_TOPIC.test(topics[1]) ||
      !ADDRESS_TOPIC.test(topics[2]) ||
      !ADDRESS_TOPIC.test(topics[3])
    )
      continue;
    const from = `0x${topics[2].slice(26)}`.toLowerCase();
    const to = `0x${topics[3].slice(26)}`.toLowerCase();
    const sign = BigInt(
      Number(to === owner.toLowerCase()) - Number(from === owner.toLowerCase()),
    );
    if (from !== owner.toLowerCase() && to !== owner.toLowerCase()) continue;
    try {
      let ids: readonly bigint[], amounts: readonly bigint[];
      if (topics[0].toLowerCase() === SINGLE && log.data.length === 130) {
        const [id, amount] = decodeAbiParameters(
          [{ type: "uint256" }, { type: "uint256" }],
          log.data as `0x${string}`,
        );
        ids = [id];
        amounts = [amount];
      } else if (topics[0].toLowerCase() === BATCH) {
        [ids, amounts] = decodeAbiParameters(
          [{ type: "uint256[]" }, { type: "uint256[]" }],
          log.data as `0x${string}`,
        );
        if (
          ids.length !== amounts.length ||
          ids.length > MAX_SIMULATION_NFT_CHANGES
        )
          continue;
      } else continue;
      for (let i = 0; i < ids.length; i++) {
        if (amounts[i] === 0n) continue;
        const key = erc1155Key(log.address, ids[i]);
        if (!changes.has(key) && changes.size >= MAX_SIMULATION_NFT_CHANGES)
          continue;
        const prior = changes.get(key);
        changes.set(key, {
          token: log.address.toLowerCase() as Address,
          tokenId: ids[i],
          delta: (prior?.delta ?? 0n) + sign * amounts[i],
        });
      }
    } catch {
      // Invalid RPC logs never erase otherwise valid asset changes.
    }
  }
  return [...changes.values()];
}

/** Only replace ERC-1155 IDs observed in logs; preserve other standards verbatim. */
export function mergeErc1155Changes(
  existing: AssetChange[],
  deltas: Erc1155Delta[],
  metadata: AssetChange[] = [],
): AssetChange[] {
  const byKey = new Map(
    deltas.map((entry) => [erc1155Key(entry.token, entry.tokenId), entry]),
  );
  const display = new Map(
    metadata
      .filter((entry) => entry.nft?.tokenId != null)
      .map((entry) => [erc1155Key(entry.address, entry.nft!.tokenId!), entry]),
  );
  const capturedKeys = new Set<string>();
  const retained = existing.filter((entry) => {
    if (entry.nft?.standard !== "erc1155" || entry.nft.tokenId === null)
      return true;
    const key = erc1155Key(entry.address, entry.nft.tokenId);
    capturedKeys.add(key);
    display.set(key, entry); // Prefer captured post-state URI/image metadata.
    return !byKey.has(key);
  });
  let nftCount = retained.filter((entry) => entry.nft).length;
  // Preserve received rows before spending remaining display slots on new IDs.
  const ordered = [...deltas].sort((left, right) =>
    Number(capturedKeys.has(erc1155Key(right.token, right.tokenId))) -
    Number(capturedKeys.has(erc1155Key(left.token, left.tokenId))),
  );
  for (const entry of ordered) {
    if (entry.delta === 0n) continue;
    if (nftCount >= MAX_SIMULATION_NFT_CHANGES) break;
    const amount = (entry.delta < 0n ? -entry.delta : entry.delta).toString();
    const previous = display.get(erc1155Key(entry.token, entry.tokenId));
    retained.push({
      ...previous,
      address: entry.token,
      symbol:
        previous?.symbol ??
        `${entry.token.slice(0, 6)}...${entry.token.slice(-4)}`,
      name: previous?.name ?? "",
      decimals: 0,
      rawDelta: entry.delta.toString(),
      formattedAmount: amount,
      valueUsd: null,
      direction: entry.delta < 0n ? "out" : "in",
      nft: {
        ...previous?.nft,
        standard: "erc1155",
        tokenId: entry.tokenId.toString(),
        amount,
      },
    });
    nftCount += 1;
  }
  return retained;
}
