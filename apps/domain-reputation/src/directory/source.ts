import {
  CURATED_DOMAINS_URL,
  PROTOCOLS_URL,
  normalizeCuratedDomains,
  normalizeProtocols,
} from "./model.js";

const TIMEOUT_MS = 30_000;
const MAX_PROTOCOL_BYTES = 24 * 1024 * 1024;
const MAX_CURATED_BYTES = 2 * 1024 * 1024;

async function fetchJson(
  url: string,
  maxBytes: number,
  fetchImpl: typeof fetch,
): Promise<unknown> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetchImpl(url, {
      headers: { accept: "application/json" },
      credentials: "omit",
      redirect: "error",
      referrerPolicy: "no-referrer",
      signal: controller.signal,
    });
    if (!response.ok)
      throw new Error(`Directory source returned HTTP ${response.status}`);
    if (Number(response.headers.get("content-length") || 0) > maxBytes) {
      await response.body?.cancel();
      throw new Error("Directory source is too large");
    }
    if (!response.body) throw new Error("Directory source has no body");
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let bytes = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > maxBytes) {
          await reader.cancel();
          throw new Error("Directory source is too large");
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } finally {
    clearTimeout(timeout);
    controller.abort();
  }
}

export async function fetchDirectory(fetchImpl: typeof fetch = fetch) {
  const results = await Promise.allSettled([
    fetchJson(PROTOCOLS_URL, MAX_PROTOCOL_BYTES, fetchImpl),
    fetchJson(CURATED_DOMAINS_URL, MAX_CURATED_BYTES, fetchImpl),
  ]);
  const [protocols, curated] = results;
  if (protocols.status === "rejected") throw protocols.reason;
  if (curated.status === "rejected") throw curated.reason;
  return {
    protocols: normalizeProtocols(protocols.value),
    curatedDomains: normalizeCuratedDomains(curated.value),
  };
}
