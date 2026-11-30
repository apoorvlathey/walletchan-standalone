# Public identity scheduling tests

`resolutionQueue.test.ts` covers shared subscriptions, active-account priority,
abandoned queued work, replayed name progress, and cancellation of follow-up
work after the last subscriber disconnects.

Related browser regressions in `../preview/` cover visible-row demand, cached
identity refresh, and cancellation across wallet surfaces. The packaged
`scripts/identity-runtime-qa.ts` check verifies that RPC requests never combine
the synthetic accounts in one identity lookup.
