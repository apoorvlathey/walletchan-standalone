import { REPUTATION_SNAPSHOT_URLS } from "@/constants/externalUrls";
import { fetchTextBounded } from "../../network/boundedHttp";
import { MAX_BYTES, type Dataset } from "./snapshot";
import { reputationRepository } from "./repository";
import { ReputationStore } from "./store";

export const reputationStore = new ReputationStore({
  ...reputationRepository(),
  now: Date.now,
  bundled: async (dataset) => {
    const { response, text } = await fetchTextBounded(
      chrome.runtime.getURL(`reputation/${dataset}.json`),
      {},
      { timeoutMs: 3_000, maxBytes: MAX_BYTES[dataset] },
    );
    if (!response.ok) throw new Error("Bundled snapshot unavailable");
    return JSON.parse(text);
  },
  download: async (dataset: Dataset, etag) => {
    const { response, text } = await fetchTextBounded(
      REPUTATION_SNAPSHOT_URLS[dataset],
      {
        headers: etag ? { "if-none-match": etag } : {},
      },
      { timeoutMs: 15_000, maxBytes: MAX_BYTES[dataset] },
    );
    return {
      status: response.status,
      text,
      etag: response.headers.get("etag"),
    };
  },
});
