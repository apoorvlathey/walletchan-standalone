import type { SafeBunkerAccount } from "../types";
import type { SafeCall } from "../safe/types";
import { normalizeTransactionValue } from "../transactionValidation";
import type { WalletSendCallsParams } from "../erc5792Types";
import { normalizeBatchCallValues } from "../batch/batchTxEncoding";

/** Same sender, capability and value policy before durable Bunker batch intake. */
export function normalizeBunkerIngressBatch(account: SafeBunkerAccount, params: WalletSendCallsParams): SafeCall[] {
  if (Number(params.chainId) !== account.chainId || params.from && params.from.toLowerCase() !== account.address.toLowerCase()) throw new Error("Bunker chain or sender mismatch");
  if (params.calls.some(c => !c.to || (c as { from?: string }).from && (c as { from?: string }).from!.toLowerCase() !== account.address.toLowerCase())) throw new Error("Bunker call sender mismatch");
  if (Object.entries(params.capabilities ?? {}).some(([key, value]) => key !== "atomic" && (value as { optional?: boolean })?.optional !== true)) throw new Error("Unsupported Bunker capability");
  const normalized = normalizeBatchCallValues(params.calls);
  if (!normalized.ok) throw new Error(normalized.error);
  return normalized.calls.map(c => ({ to: c.to!, value: BigInt(c.value || "0x0").toString() as `${bigint}`, data: c.data || "0x", operation: 0 }));
}

export function normalizeBunkerIngressTransaction(account: SafeBunkerAccount, tx: any): SafeCall[] {
  if (Number(tx.chainId) !== account.chainId || tx.from && tx.from.toLowerCase() !== account.address.toLowerCase()) throw new Error("Bunker chain or sender mismatch");
  if (!tx.to || tx.authorizationList !== undefined || tx.type === "0x4") throw new Error("Bunker contract creation and EOA authorization are unsupported");
  const value = normalizeTransactionValue(tx.value); if (!value.ok) throw new Error(value.error);
  return [{ to: tx.to, value: BigInt(value.value).toString() as `${bigint}`, data: tx.data || "0x", operation: 0 }];
}
