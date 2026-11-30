/** ERC-7828 EVM input and ERC-7930 codecs. No storage or network effects. */
import { getAddress, isAddress, keccak256, type Address, type Hex } from "viem";
import { normalize } from "viem/ens";

export class InteroperableNameError extends Error {
  constructor(message = "Invalid chain-specific recipient.") { super(message); this.name = "InteroperableNameError"; }
}

export interface InteroperableName {
  addressOrName: string;
  isEnsName: boolean;
  chain: string;
  explicitChainId: number | null;
  checksum: string | null;
}

export function parseInteroperableName(input: string): InteroperableName {
  if (input.length > 600) throw new InteroperableNameError("Recipient is too long.");
  const match = /^([.\-:_%a-zA-Z0-9]+)@([.\-:_a-zA-Z0-9]+)(?:#([0-9A-F]{8}))?$/.exec(input.trim());
  if (!match) throw new InteroperableNameError("Use name.eth@chain or 0x…@chain, with an optional eight-character uppercase checksum.");
  const [, addressPart, chainPart, checksum] = match;
  let addressOrName: string;
  const isEnsName = addressPart.includes(".");
  try {
    if (isEnsName) addressOrName = normalize(addressPart);
    else {
      if (!isAddress(addressPart)) throw new InteroperableNameError();
      addressOrName = getAddress(addressPart);
    }
  } catch { throw new InteroperableNameError("Enter a valid Ethereum address or ENS name before @."); }
  let explicitChainId: number | null = null;
  let chain: string;
  if (chainPart.includes(":")) {
    if (!/^eip155:[1-9][0-9]*$/.test(chainPart)) throw new InteroperableNameError("Only Ethereum-compatible eip155 chain identifiers are supported.");
    explicitChainId = Number(chainPart.slice(7));
    if (!Number.isSafeInteger(explicitChainId)) throw new InteroperableNameError("This chain ID is not supported.");
    chain = chainPart;
  } else {
    try { chain = normalize(chainPart); }
    catch { throw new InteroperableNameError("Invalid destination chain label."); }
    if (chain.length > 246) throw new InteroperableNameError("Destination chain label is too long.");
  }
  return { addressOrName, isEnsName, chain, explicitChainId, checksum: checksum ?? null };
}

function chainReference(chainId: number): string {
  if (!Number.isSafeInteger(chainId) || chainId <= 0) throw new InteroperableNameError("Invalid destination chain ID.");
  const hex = BigInt(chainId).toString(16);
  return hex.padStart(Math.ceil(hex.length / 2) * 2, "0");
}

export function encodeEvmInteroperableAddress(address: Address, chainId: number): Hex {
  const ref = chainReference(chainId);
  return `0x00010000${(ref.length / 2).toString(16).padStart(2, "0")}${ref}14${getAddress(address).slice(2).toLowerCase()}`;
}

export function interoperableNameChecksum(address: Address, chainId: number): string {
  const encoded = encodeEvmInteroperableAddress(address, chainId);
  // ERC-7828 hashes the canonical binary payload without its two-byte Version.
  return keccak256(`0x${encoded.slice(6)}`).slice(2, 10).toUpperCase();
}

/** Registry data must identify one EVM chain, with no embedded account address. */
export function decodeEvmChainIdentifier(data: Hex): number {
  if (data.length > 78 || !/^0x[0-9a-f]+$/i.test(data) || data.length % 2 !== 0 || data.slice(2, 6) !== "0001") {
    throw new InteroperableNameError("Unsupported chain registry record.");
  }
  if (data.slice(6, 10) !== "0000") throw new InteroperableNameError("This recipient uses a non-EVM network, which is not supported.");
  const length = Number.parseInt(data.slice(10, 12), 16);
  const ref = data.slice(12, 12 + length * 2);
  if (!length || length > 32 || data.length !== 14 + length * 2 || data.slice(-2) !== "00" ||
    (length > 1 && ref.startsWith("00"))) throw new InteroperableNameError("Invalid chain registry record.");
  const chainId = Number(BigInt(`0x${ref}`));
  if (!Number.isSafeInteger(chainId) || chainId <= 0) throw new InteroperableNameError("This destination chain ID is not supported.");
  return chainId;
}
