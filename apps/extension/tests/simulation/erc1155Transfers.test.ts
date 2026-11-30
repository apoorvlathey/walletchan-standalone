import assert from "node:assert/strict";
import test from "node:test";
import { encodeAbiParameters, type Address } from "viem";

import {
  mergeErc1155Changes,
  parseErc1155Transfers,
} from "../../src/chrome/simulation/erc1155Transfers";
import { MAX_SIMULATION_NFT_CHANGES } from "../../src/chrome/simulation/constants";
import type { AssetChange } from "../../src/chrome/simulation/types";

const OWNER = "0x1111111111111111111111111111111111111111";
const PEER = "0x2222222222222222222222222222222222222222";
const TOKEN: Address = "0x3333333333333333333333333333333333333333";
const OTHER: Address = "0x4444444444444444444444444444444444444444";
const SINGLE =
  "0xc3d58168c5ae7397731d063d5bbf3d657854427343f4c083240f7aacaa2d0f62";
const BATCH =
  "0x4a39dc06d4c0dbc64b70af90fd698a233a518aa5d07e595d983b8c0526c8f7fb";
const topic = (address: string) => `0x${"0".repeat(24)}${address.slice(2)}`;
function single(
  from = OWNER,
  to = PEER,
  id = 7n,
  amount = 3n,
  address = TOKEN,
) {
  return {
    address,
    topics: [SINGLE, topic(PEER), topic(from), topic(to)],
    data: encodeAbiParameters(
      [{ type: "uint256" }, { type: "uint256" }],
      [id, amount],
    ),
  };
}
function batch(ids: bigint[], amounts: bigint[]) {
  return {
    address: TOKEN,
    topics: [BATCH, topic(PEER), topic(OWNER), topic(PEER)],
    data: encodeAbiParameters(
      [{ type: "uint256[]" }, { type: "uint256[]" }],
      [ids, amounts],
    ),
  };
}

test("single/batch ERC-1155 sends retain exact quantities and independent IDs/collections", () => {
  assert.deepEqual(
    parseErc1155Transfers(
      [
        single(),
        batch([7n, 9n], [2n, 8n]),
        single(PEER, OWNER, 9n, 3n),
        single(OWNER, PEER, 7n, 2n, OTHER),
      ],
      OWNER.toUpperCase(),
    ),
    [
      { token: TOKEN, tokenId: 7n, delta: -5n },
      { token: TOKEN, tokenId: 9n, delta: -5n },
      { token: OTHER, tokenId: 7n, delta: -2n },
    ],
  );
});

test("netting handles duplicate batch IDs, receives, self-transfers, mint/burn and round trips", () => {
  const zero = `0x${"0".repeat(40)}`;
  assert.deepEqual(
    parseErc1155Transfers(
      [
        single(PEER, OWNER, 1n, 4n),
        single(OWNER, PEER, 1n, 4n),
        batch([2n, 2n], [1n, 2n]),
        single(OWNER, OWNER, 3n, 5n),
        single(zero, OWNER, 4n, 8n),
        single(OWNER, zero, 5n, 6n),
        single(PEER, OTHER),
        single(OWNER, PEER, 6n, 0n),
      ],
      OWNER,
    ),
    [
      { token: TOKEN, tokenId: 1n, delta: 0n },
      { token: TOKEN, tokenId: 2n, delta: -3n },
      { token: TOKEN, tokenId: 3n, delta: 0n },
      { token: TOKEN, tokenId: 4n, delta: 8n },
      { token: TOKEN, tokenId: 5n, delta: -6n },
    ],
  );
});

test("malformed, unrelated, ERC-20 and ERC-721 events do not become ERC-1155 transfers", () => {
  const transfer =
    "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
  assert.deepEqual(
    parseErc1155Transfers(
      [
        null,
        {},
        single(PEER, OTHER),
        { ...single(), address: "bad" },
        { ...single(), data: "0x" },
        { ...single(), topics: [SINGLE, topic(PEER), "0x01", topic(PEER)] },
        {
          ...single(),
          topics: [SINGLE, topic(PEER), `0x${"ff".repeat(32)}`, topic(PEER)],
        },
        { ...single(), topics: [transfer, topic(OWNER), topic(PEER)] },
        {
          ...single(),
          topics: [transfer, topic(OWNER), topic(PEER), topic(PEER)],
        },
        batch([1n, 2n], [1n]),
      ],
      OWNER,
    ),
    [],
  );
});

test("ERC-1155 working sets remain bounded while retained IDs continue to net", () => {
  const logs = Array.from({ length: MAX_SIMULATION_NFT_CHANGES + 10 }, (_, i) =>
    single(OWNER, PEER, BigInt(i)),
  );
  logs.push(single(PEER, OWNER, 0n, 1n));
  const deltas = parseErc1155Transfers(logs, OWNER);
  assert.equal(deltas.length, MAX_SIMULATION_NFT_CHANGES);
  assert.equal(deltas[0].delta, -2n);
});

function row(standard?: "erc721" | "erc1155", id = "7"): AssetChange {
  return {
    address: TOKEN,
    symbol: "NFT",
    name: "Fixture",
    decimals: 0,
    rawDelta: "3",
    formattedAmount: "3",
    valueUsd: null,
    direction: "in",
    ...(standard
      ? {
          nft: {
            standard,
            tokenId: id,
            amount: "3",
            tokenUri: "data:application/json,{}",
            metadataLoading: false,
          },
        }
      : {}),
  };
}

test("merging preserves ERC-20/ERC-721 rows and incoming NFT metadata, without duplicates", () => {
  const erc20 = row(),
    erc721 = row("erc721"),
    received = row("erc1155");
  const otherId = row("erc1155", "9");
  const merged = mergeErc1155Changes(
    [erc20, erc721, received, otherId],
    [{ token: TOKEN, tokenId: 7n, delta: -2n }],
  );
  assert.deepEqual(merged.slice(0, 3), [erc20, erc721, otherId]);
  assert.equal(merged[0], erc20);
  assert.equal(merged[1], erc721);
  assert.equal(merged[3].direction, "out");
  assert.equal(merged[3].rawDelta, "-2");
  assert.equal(merged[3].nft?.amount, "2");
  assert.equal(merged[3].nft?.tokenUri, received.nft?.tokenUri);
  assert.deepEqual(
    mergeErc1155Changes([received], [{ token: TOKEN, tokenId: 7n, delta: 0n }]),
    [],
  );
  const incoming = mergeErc1155Changes(
    [received],
    [{ token: TOKEN, tokenId: 7n, delta: 5n }],
  );
  assert.equal(incoming[0].direction, "in");
  assert.equal(incoming[0].nft?.amount, "5");
});

test("supplemental NFT rows share the existing display budget", () => {
  const existing = Array.from({ length: MAX_SIMULATION_NFT_CHANGES }, (_, index) => row("erc721", String(index)));
  assert.deepEqual(mergeErc1155Changes(existing, [{ token: TOKEN, tokenId: 7n, delta: -3n }]), existing);
  const received = row("erc1155");
  const merged = mergeErc1155Changes([...existing.slice(1), received], [
    { token: TOKEN, tokenId: 9n, delta: -3n },
    { token: TOKEN, tokenId: 7n, delta: 5n },
  ]);
  assert.equal(merged.length, MAX_SIMULATION_NFT_CHANGES);
  assert.equal(merged.at(-1)?.nft?.tokenId, "7");
  assert.equal(merged.at(-1)?.rawDelta, "5");
});
