import {
  DATASETS,
  REFRESH_MS,
  parseCacheRecord,
  parseSnapshot,
  type CacheRecord,
  type Dataset,
  type Snapshot,
} from "./snapshot";

interface Dependencies {
  read: (dataset: Dataset) => Promise<unknown>;
  write: (dataset: Dataset, record: CacheRecord) => Promise<unknown>;
  bundled: (dataset: Dataset) => Promise<unknown>;
  download: (
    dataset: Dataset,
    etag: string | null,
  ) => Promise<{ status: number; text: string; etag: string | null }>;
  now: () => number;
}

export class ReputationStore {
  #records = new Map<Dataset, CacheRecord>();
  #initializing: Promise<void> | undefined;
  #refreshing: Promise<void> | undefined;
  constructor(private readonly dependencies: Dependencies) {}

  initialize(): Promise<void> {
    return (this.#initializing ??= Promise.all(
      DATASETS.map(async (dataset) => {
        const [cached, bundled] = await Promise.all([
          this.dependencies
            .read(dataset)
            .then((data) =>
              parseCacheRecord(data, dataset, this.dependencies.now()),
            )
            .catch(() => null),
          this.dependencies
            .bundled(dataset)
            .then((data) =>
              parseSnapshot(data, dataset, this.dependencies.now()),
            )
            .catch(() => null),
        ]);
        if (
          cached &&
          (!bundled ||
            Date.parse(cached.snapshot.fetchedAt) >=
              Date.parse(bundled.fetchedAt))
        ) {
          this.#records.set(dataset, cached);
        } else if (bundled) {
          this.#records.set(dataset, {
            snapshot: bundled,
            etag: null,
            checkedAt: 0,
            attemptedAt: 0,
          });
        }
      }),
    ).then(() => {}));
  }

  /** Local IO only; checking a connection can never initiate a remote fetch. */
  async snapshots(): Promise<Partial<Record<Dataset, Snapshot>>> {
    await this.initialize();
    return Object.fromEntries(
      [...this.#records].map(([key, record]) => [key, record.snapshot]),
    );
  }

  refresh(): Promise<void> {
    return (this.#refreshing ??= this.#refresh().finally(() => {
      this.#refreshing = undefined;
    }));
  }

  async #refresh(): Promise<void> {
    await this.initialize();
    await Promise.all(
      DATASETS.map(async (dataset) => {
        const previous = this.#records.get(dataset);
        const now = this.dependencies.now();
        if (
          previous &&
          ((previous.checkedAt > 0 &&
            now - previous.checkedAt < REFRESH_MS[dataset]) ||
            (previous.attemptedAt > 0 && now - previous.attemptedAt < 300_000))
        )
          return;
        // Retain completed failures with the last good data for restart-safe backoff.
        let next = previous ? { ...previous, attemptedAt: now } : undefined;
        try {
          const response = await this.dependencies.download(
            dataset,
            previous?.etag ?? null,
          );
          if (response.status === 304) {
            if (!previous?.etag) throw new Error("Unexpected cache response");
            // Revalidation is not upstream freshness. Keep snapshot.fetchedAt unchanged.
            next = { ...previous, checkedAt: now, attemptedAt: now };
          } else if (response.status === 200) {
            const snapshot = await parseSnapshot(
              JSON.parse(response.text),
              dataset,
              now,
            );
            if (
              !snapshot ||
              (previous &&
                Date.parse(snapshot.fetchedAt) <
                  Date.parse(previous.snapshot.fetchedAt))
            ) {
              throw new Error("Invalid or older snapshot");
            }
            next = {
              snapshot,
              etag: response.etag,
              checkedAt: now,
              attemptedAt: now,
            };
          } else throw new Error("Snapshot download unavailable");
        } catch {
          /* Existing data remains usable, including stale known threats. */
        }
        if (next) {
          this.#records.set(dataset, next);
          await this.dependencies.write(dataset, next).catch(() => {});
        }
      }),
    );
  }
}
