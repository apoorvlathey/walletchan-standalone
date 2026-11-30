export const REPUTATION_REFRESH_ALARM = "walletchan-reputation-refresh-v1";

export function registerReputationRefreshLifecycle(dependencies: {
  alarms: Pick<typeof chrome.alarms, "get" | "create" | "onAlarm"> | undefined;
  initialize: () => Promise<void>;
  refresh: () => Promise<void>;
}): void {
  const refresh = () => {
    void Promise.resolve()
      .then(() => dependencies.refresh())
      .catch(() => {});
  };
  try {
    dependencies.alarms?.onAlarm.addListener((alarm) => {
      if (alarm.name === REPUTATION_REFRESH_ALARM) refresh();
    });
  } catch {
    /* Public cache failures must not interrupt wallet startup. */
  }
  // No await in lifecycle composition: cache/storage/network failures cannot
  // delay auth restoration, pending request recovery, or listener registration.
  void Promise.resolve()
    .then(async () => {
      const alarm = await dependencies.alarms?.get(REPUTATION_REFRESH_ALARM);
      if (!alarm)
        return dependencies.alarms?.create(REPUTATION_REFRESH_ALARM, {
          periodInMinutes: 5,
          delayInMinutes: 5 + Math.random(),
        });
    })
    .catch(() => {});
  void Promise.resolve()
    .then(() => dependencies.initialize())
    .then(refresh)
    .catch(() => {});
}
