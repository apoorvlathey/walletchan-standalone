import { decodeFunctionResult, encodeFunctionData, getAddress, namehash, parseAbi, toHex, type Address } from "viem";
import { packetToBytes } from "viem/ens";
import { ensCoinType, getMainnetNameServiceClient } from "./ensUtils";
import { decodeEvmChainIdentifier, interoperableNameChecksum, InteroperableNameError, type InteroperableName } from "./interoperableNames";

const dataAbi = parseAbi(["function data(bytes32 node, string key) view returns (bytes)"]);
const resolveAbi = parseAbi(["function resolve(bytes name, bytes data) view returns (bytes)"]);
const chainCache = new Map<string, { chainId: number; expiresAt: number }>();
const pendingChains = new Map<string, Promise<number>>();
const CHAIN_CACHE_TTL = 60 * 60 * 1000;

export async function resolveInteroperableChain(parsed: InteroperableName): Promise<number> {
  if (parsed.explicitChainId !== null) return parsed.explicitChainId;
  const client = await getMainnetNameServiceClient();
  const key = `${client.transport.url}:${parsed.chain}`;
  const cached = chainCache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.chainId;
  const pending = pendingChains.get(key);
  if (pending) return pending;
  const request = (async () => {
    // on.eth owns its wildcard subnames; do not substitute a local alias list.
    const resolver = await client.getEnsResolver({ name: "on.eth" });
    if (!resolver || /^0x0{40}$/i.test(resolver)) throw new InteroperableNameError("Chain registry is unavailable. Check your Ethereum RPC.");
    const name = `${parsed.chain}.on.eth`;
    const result = await client.readContract({
      address: resolver, abi: resolveAbi, functionName: "resolve",
      args: [toHex(packetToBytes(name)), encodeFunctionData({
        abi: dataAbi, functionName: "data", args: [namehash(name), "interoperable-address"],
      })],
    });
    const chainId = decodeEvmChainIdentifier(decodeFunctionResult({ abi: dataAbi, functionName: "data", data: result }));
    if (chainCache.size >= 128) chainCache.delete(chainCache.keys().next().value!);
    chainCache.set(key, { chainId, expiresAt: Date.now() + CHAIN_CACHE_TTL });
    return chainId;
  })();
  pendingChains.set(key, request);
  try { return await request; } finally { pendingChains.delete(key); }
}

export async function resolveInteroperableAddress(parsed: InteroperableName, chainId: number): Promise<Address> {
  let address: Address | null;
  if (parsed.isEnsName) {
    if (chainId > 0x7fffffff) throw new InteroperableNameError("This destination chain does not support ENS address resolution.");
    const client = await getMainnetNameServiceClient();
    address = await client.getEnsAddress({ name: parsed.addressOrName, coinType: ensCoinType(chainId) });
    if (!address || /^0x0{40}$/i.test(address)) throw new InteroperableNameError("This ENS name has no receiving address on the destination network.");
  } else address = getAddress(parsed.addressOrName);
  if (parsed.checksum && interoperableNameChecksum(address, chainId) !== parsed.checksum) {
    throw new InteroperableNameError("Recipient checksum does not match this address and network.");
  }
  return getAddress(address);
}
