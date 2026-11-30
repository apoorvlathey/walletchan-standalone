import { getPendingDappConnectionRequests } from "../requests/dappPermissionStorage";
import type { DappConnectionReputation } from "./reputationModel";
import { checkLocalReputation } from "./reputation/detector";
import { reputationStore } from "./reputation/runtime";

export async function getDappConnectionReputation(
  requestId: unknown,
): Promise<
  | { success: true; reputation: DappConnectionReputation }
  | { success: false; error: string }
> {
  if (
    typeof requestId !== "string" ||
    requestId.length === 0 ||
    requestId.length > 256
  ) {
    return { success: false, error: "Invalid connection request" };
  }
  const pending = (await getPendingDappConnectionRequests()).find(
    (request) => request.id === requestId,
  );
  if (!pending) {
    return { success: false, error: "Connection request not found" };
  }

  let reputation: DappConnectionReputation;
  try {
    reputation = checkLocalReputation(pending.hostname, await reputationStore.snapshots());
  } catch {
    reputation = { status: "unverified", reason: "check-unavailable" };
  }
  return {
    success: true,
    reputation,
  };
}
