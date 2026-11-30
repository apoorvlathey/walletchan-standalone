import { DIRECTORY_REFRESH_MS, type DirectorySnapshot } from "./model.js";
import { DirectoryRepository } from "./repository.js";
import { fetchDirectory } from "./source.js";

export class DirectoryManager {
  #snapshot: DirectorySnapshot | null = null;
  #timer: ReturnType<typeof setInterval> | null = null;
  #refreshing: Promise<void> | null = null;

  constructor(
    private readonly repository: DirectoryRepository,
    private readonly fetchSource = fetchDirectory,
    private readonly now: () => number = Date.now,
  ) {}

  get snapshot() {
    return this.#snapshot;
  }

  async start(): Promise<void> {
    this.#snapshot = await this.repository.load();
    const refresh = () => {
      void this.refresh().catch(() => {
        // Do not log upstream payloads, request headers, or URLs from the dataset.
        console.error("[domain-reputation]", {
          event: "directory_sync_failed",
        });
      });
    };
    // Retry failures every five minutes; successful snapshots are reused for 12h.
    this.#timer = setInterval(refresh, 5 * 60 * 1_000);
    this.#timer.unref();
    refresh();
  }

  stop(): void {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
  }

  refresh(): Promise<void> {
    if (this.#refreshing) return this.#refreshing;
    const age = this.#snapshot
      ? this.now() - Date.parse(this.#snapshot.fetchedAt)
      : Infinity;
    if (age >= 0 && age < DIRECTORY_REFRESH_MS) return Promise.resolve();
    this.#refreshing = this.#refresh().finally(() => {
      this.#refreshing = null;
    });
    return this.#refreshing;
  }

  async #refresh(): Promise<void> {
    const data = await this.fetchSource();
    const snapshot: DirectorySnapshot = {
      schemaVersion: 1,
      fetchedAt: new Date(this.now()).toISOString(),
      ...data,
    };
    await this.repository.save(snapshot);
    this.#snapshot = snapshot;
  }
}
