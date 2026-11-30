import {
  decodeAbiParameters,
  getAddress,
  toHex,
  type Address,
  type Hex,
  type PublicClient,
  type StateOverride,
} from "viem";

import { parseErc1155Transfers, type Erc1155Delta } from "./erc1155Transfers";
import { SIMULATOR_ABI } from "./simulatorContract";

interface SimulatorCall {
  account: Address;
  to: Address;
  data: Hex;
  gas: bigint;
  stateOverride: StateOverride;
}

interface SimulatorCallResult {
  data?: Hex;
  erc1155Deltas?: Erc1155Delta[];
}

const cooldowns = new WeakMap<PublicClient, Map<string, number>>();
const MAX_TRACE_FRAMES = 512;
const MAX_TRACE_DEPTH = 32;
const MAX_LOGS = 8192;

function object(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function simulatorOutput(value: unknown): value is Hex {
  if (typeof value !== "string" || !/^0x(?:[a-f0-9]{2})+$/i.test(value))
    return false;
  try {
    // Both simulator entry points share these exact output types. Reject
    // malformed optional results before allowing their logs to supplement it.
    decodeAbiParameters(SIMULATOR_ABI[0].outputs, value as Hex);
    return true;
  } catch {
    return false;
  }
}

function rpcOverrides(overrides: StateOverride) {
  return Object.fromEntries(
    overrides.map(({ address, balance, nonce, code, state, stateDiff }) => [
      getAddress(address),
      {
        ...(balance === undefined ? {} : { balance: toHex(balance) }),
        ...(nonce === undefined ? {} : { nonce: toHex(nonce) }),
        ...(code === undefined ? {} : { code }),
        ...(state === undefined
          ? {}
          : {
              state: Object.fromEntries(
                state.map(({ slot, value }) => [slot, value]),
              ),
            }),
        ...(stateDiff === undefined
          ? {}
          : {
              stateDiff: Object.fromEntries(
                stateDiff.map(({ slot, value }) => [slot, value]),
              ),
            }),
      },
    ]),
  );
}

/** Failed frames and all descendants are excluded, including caught reverts. */
export function successfulTraceLogs(value: unknown): unknown[] | null {
  const logs: unknown[] = [];
  let frames = 0;
  function walk(value: unknown, depth: number): boolean {
    const frame = object(value);
    if (!frame || ++frames > MAX_TRACE_FRAMES || depth > MAX_TRACE_DEPTH)
      return false;
    if (frame.error) return true;
    if (Array.isArray(frame.logs))
      logs.push(...frame.logs.slice(0, MAX_LOGS + 1));
    if (logs.length > MAX_LOGS) return false;
    if (Array.isArray(frame.calls)) {
      for (const child of frame.calls)
        if (!walk(child, depth + 1)) return false;
    }
    return true;
  }
  return walk(value, 0) ? logs : null;
}

/**
 * Retain the original eth_call as the authority and replay the SAME bytecode/
 * overrides to obtain logs. Only matching simulator outputs may supplement it.
 * Providers can differ in block context or optional-method execution behavior;
 * neither may replace existing native/ERC-20/ERC-721 results or revert verdicts.
 * RPCs without either logging API retain the original eth_call behavior.
 */
export async function callSimulatorWithLogs(
  client: PublicClient,
  call: SimulatorCall,
): Promise<SimulatorCallResult> {
  const primaryPromise = client.call(call);
  const [primary, logged] = await Promise.all([
    primaryPromise,
    captureSimulatorLogs(client, call, primaryPromise).catch(() => null),
  ]);
  return primary.data &&
    logged?.data?.toLowerCase() === primary.data.toLowerCase()
    ? { ...primary, erc1155Deltas: logged.erc1155Deltas }
    : primary;
}

async function captureSimulatorLogs(
  client: PublicClient,
  call: SimulatorCall,
  primary: Promise<{ data?: Hex }>,
): Promise<SimulatorCallResult | null> {
  const tx = {
    from: getAddress(call.account),
    to: getAddress(call.to),
    data: call.data,
    gas: toHex(call.gas),
  };
  const stateOverrides = rpcOverrides(call.stateOverride);
  const cache = cooldowns.get(client) ?? new Map<string, number>();
  cooldowns.set(client, cache);
  for (const method of ["eth_simulateV1", "debug_traceCall"] as const) {
    if ((cache.get(method) ?? 0) > Date.now()) continue;
    try {
      const params =
        method === "eth_simulateV1"
          ? [
              {
                blockStateCalls: [{ stateOverrides, calls: [tx] }],
                validation: false,
                traceTransfers: false,
              },
              "latest",
            ]
          : [
              tx,
              "latest",
              {
                tracer: "callTracer",
                timeout: "5s",
                tracerConfig: { withLog: true },
                stateOverrides,
              },
            ];
      // The configured client's secure transport retains deadline/byte bounds.
      // Optional logging probes never retry or replace the ordinary eth_call.
      const response: unknown = await client.request(
        { method, params } as never,
        { retryCount: 0 },
      );
      const block =
        Array.isArray(response) && response.length === 1
          ? object(response[0])
          : null;
      const calls = block && Array.isArray(block.calls) ? block.calls : [];
      const result =
        method === "eth_simulateV1" ? object(calls[0]) : object(response);
      const data =
        method === "eth_simulateV1" ? result?.returnData : result?.output;
      const successful =
        method === "eth_simulateV1"
          ? calls.length === 1 && result?.status === "0x1"
          : !!result && !result.error;
      const logs =
        method === "eth_simulateV1"
          ? result &&
            Array.isArray(result.logs) &&
            result.logs.length <= MAX_LOGS
            ? result.logs
            : null
          : successfulTraceLogs(response);
      if (successful && simulatorOutput(data) && logs !== null) {
        // eth_simulateV1 can use a different hypothetical block context. Try
        // the trace fallback if it disagrees, without disabling it globally.
        if (data.toLowerCase() !== (await primary).data?.toLowerCase()) continue;
        return {
          data,
          erc1155Deltas: parseErc1155Transfers(logs, call.account),
        };
      }
      cache.set(method, Date.now() + 60_000);
    } catch (error) {
      const code =
        (error as { code?: number; cause?: { code?: number } })?.code ??
        (error as { cause?: { code?: number } })?.cause?.code;
      cache.set(method, Date.now() + (code === -32601 ? 600_000 : 60_000));
    }
  }
  return null;
}
