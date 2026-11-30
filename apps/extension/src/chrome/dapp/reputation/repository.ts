import type { CacheRecord, Dataset } from "./snapshot";

/** Disposable public data in a separate DB. Never opens wallet/history stores. */
export function reputationRepository() {
  const transact = <T>(dataset: Dataset, value?: CacheRecord): Promise<T> =>
    new Promise((resolve, reject) => {
      let db: IDBDatabase | undefined;
      let transaction: IDBTransaction | undefined;
      let settled = false;
      const timeout = setTimeout(() => {
        settled = true;
        try {
          transaction?.abort();
        } catch {
          /* Already completed. */
        }
        db?.close();
        reject(new Error("Reputation cache unavailable"));
      }, 2_000);
      const fail = () => {
        settled = true;
        clearTimeout(timeout);
        db?.close();
        reject(new Error("Reputation cache unavailable"));
      };
      let request: IDBOpenDBRequest;
      try {
        request = indexedDB.open("walletchan-reputation-v1", 1);
      } catch {
        fail();
        return;
      }
      request.onupgradeneeded = () =>
        request.result.createObjectStore("snapshots");
      request.onerror = fail;
      request.onblocked = fail;
      request.onsuccess = () => {
        db = request.result;
        if (settled) {
          db.close();
          return;
        }
        db.onversionchange = () => db?.close();
        try {
          transaction = db.transaction(
            "snapshots",
            value ? "readwrite" : "readonly",
          );
        } catch {
          fail();
          return;
        }
        const store = transaction.objectStore("snapshots");
        const operation = value
          ? store.put(value, dataset)
          : store.get(dataset);
        transaction.oncomplete = () => {
          clearTimeout(timeout);
          db?.close();
          resolve(operation.result as T);
        };
        transaction.onabort = fail;
        transaction.onerror = fail;
      };
    });
  return {
    read: (dataset: Dataset) => transact<unknown>(dataset),
    write: (dataset: Dataset, value: CacheRecord) =>
      transact<void>(dataset, value),
  };
}
