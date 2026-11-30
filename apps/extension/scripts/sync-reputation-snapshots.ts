import { mkdir, writeFile } from "node:fs/promises";
import { REPUTATION_SNAPSHOT_URLS } from "../src/constants/externalUrls";
import {
  DATASETS,
  MAX_BYTES,
  parseSnapshot,
} from "../src/chrome/dapp/reputation/snapshot";
import { fetchTextBounded } from "../src/chrome/network/boundedHttp";

const destination = new URL("../public/reputation/", import.meta.url);
await mkdir(destination, { recursive: true });
for (const dataset of DATASETS) {
  const { response, text } = await fetchTextBounded(
    REPUTATION_SNAPSHOT_URLS[dataset],
    {},
    {
      timeoutMs: 30_000,
      maxBytes: MAX_BYTES[dataset],
    },
  );
  const snapshot = response.ok
    ? await parseSnapshot(JSON.parse(text), dataset)
    : null;
  if (!snapshot) throw new Error(`Invalid ${dataset} snapshot`);
  await writeFile(new URL(`${dataset}.json`, destination), text + "\n");
  console.log(
    `${dataset}: bundled validated snapshot from ${snapshot.fetchedAt}`,
  );
}
