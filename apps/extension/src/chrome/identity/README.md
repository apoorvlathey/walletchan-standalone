# Public identity scheduling audit map

`resolutionQueue.ts` schedules independent address-and-chain identity jobs across
trusted wallet surfaces. It bounds concurrency and queued work, prioritizes the
active account, shares only matching jobs, and cancels demand when subscribers
disconnect. It does not combine different account addresses into one lookup.

The trusted-UI port boundary lives in `../background/lifecycle/identityPorts.ts`;
name verification, RPC selection, and avatar fetching remain in their owning
identity helpers. Review queue behavior in `../../../tests/identity/` and
end-to-end demand/privacy coverage in `../../../tests/preview/`.
