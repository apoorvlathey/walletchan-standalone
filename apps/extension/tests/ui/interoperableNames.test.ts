import assert from "node:assert/strict";
import test from "node:test";
import { parseInteroperableName, decodeEvmChainIdentifier, encodeEvmInteroperableAddress, interoperableNameChecksum } from "../../src/lib/interoperableNames";

const address = "0xFe89cc7aBB2C4183683ab71653C4cdc9B02D44b7";
test("ERC-7828 parses ENS labels, explicit chain IDs and checksummed raw addresses", () => {
  assert.deepEqual(parseInteroperableName("Wallet.ENSDAO.eth@Ethereum"), {
    addressOrName: "wallet.ensdao.eth", isEnsName: true, chain: "ethereum", explicitChainId: null, checksum: null,
  });
  assert.equal(parseInteroperableName("alice.eth@eip155:8453").explicitChainId, 8453);
  const raw = parseInteroperableName(`${address}@eip155:1#80B12379`);
  assert.equal(raw.addressOrName, address);
  assert.equal(raw.isEnsName, false);
  assert.equal(raw.checksum, "80B12379");
});
test("ERC-7930 EVM encoding and ERC-7828 checksum match published vectors", () => {
  assert.equal(encodeEvmInteroperableAddress(address, 1), "0x00010000010114fe89cc7abb2c4183683ab71653c4cdc9b02d44b7");
  assert.equal(interoperableNameChecksum(address, 1), "80B12379");
  assert.equal(decodeEvmChainIdentifier("0x00010000010100"), 1);
  assert.equal(decodeEvmChainIdentifier("0x0001000002210500"), 8453);
  assert.notEqual(interoperableNameChecksum(address, 8453), "80B12379");
});
test("malformed, ambiguous and unsupported chain-qualified inputs fail closed", () => {
  for (const input of ["alice.eth@", "@ethereum", "alice.eth@@base", "alice.eth@eip155:0", "alice.eth@eip155:01", "alice.eth@eip155:-1", "alice.eth@solana:abc", "alice.eth@eip155:9007199254740992", "alice.eth@ethereum#abcd1234", "alice.eth@ethereum#123", "alice@base", "alice.eth@base/evil", "a".repeat(601)]) {
    assert.throws(() => parseInteroperableName(input), undefined, input);
  }
});
test("chain registry records require a canonical, exact, supported chain identifier", () => {
  for (const data of ["0x", "0x00020000010100", "0x00010002010100", "0x000100000000", "0x00010000010000", "0x0001000002000100", "0x00010000010101ff", "0x0001000001010000", "0x0001000001ff", "0x0001000007ffffffffffffff00"] as const) {
    assert.throws(() => decodeEvmChainIdentifier(data), undefined, data);
  }
});
