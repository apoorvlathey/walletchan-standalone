/** Shared across extension surfaces. Jobs never combine identity inputs. */
export function createIdentityQueue<T>(limit = 2, capacity = 128) {
  type Listener = { result: (value: T) => void; error: () => void; progress: (value: T) => void };
  type Job = { key: string; priority: number; run: (progress: (value: T) => void, needed: () => boolean) => Promise<T>; listeners: Set<Listener>; started: boolean; latest?: T };
  const jobs = new Map<string, Job>();
  let running = 0;
  const drain = () => {
    while (running < limit) {
      const job = [...jobs.values()].filter((item) => !item.started && item.listeners.size)
        .sort((a, b) => a.priority - b.priority)[0];
      if (!job) return;
      job.started = true;
      running++;
      void Promise.resolve().then(() => job.run((value) => {
        job.latest = value;
        for (const listener of job.listeners) listener.progress(value);
      }, () => job.listeners.size > 0)).then(
        (value) => { for (const listener of job.listeners) listener.result(value); },
        () => { for (const listener of job.listeners) listener.error(); },
      ).finally(() => {
        if (jobs.get(job.key) === job) jobs.delete(job.key);
        running--;
        drain();
      });
    }
  };
  return {
    subscribe(key: string, priority: number, run: Job["run"], listener: Listener): () => void {
      let job = jobs.get(key);
      if (!job) {
        if (jobs.size >= capacity) { listener.error(); return () => {}; }
        job = { key, priority, run, listeners: new Set(), started: false };
        jobs.set(key, job);
      }
      job.priority = Math.min(job.priority, priority);
      job.listeners.add(listener);
      if (job.latest !== undefined) listener.progress(job.latest);
      // Collect synchronous subscriptions before choosing active-account priority.
      queueMicrotask(drain);
      return () => {
        job!.listeners.delete(listener);
        if (!job!.started && !job!.listeners.size) jobs.delete(key);
      };
    },
  };
}
