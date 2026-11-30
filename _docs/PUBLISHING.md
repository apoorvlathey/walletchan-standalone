# Publishing & Distribution

WalletChan is distributed through two channels.

## Distribution Channels

|                      | GitHub Releases (sideloading)                                          | Chrome Web Store                                                                                          |
| -------------------- | ---------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| **Format**           | ZIP (load as unpacked in developer mode)                               | CWS package                                                                                               |
| **Update mechanism** | Manual (download new zip, refresh)                                     | CWS built-in auto-update                                                                                  |
| **Audience**         | Beta testers, developers                                               | General public                                                                                            |
| **Speed**            | Instant (GitHub Release publishes immediately)                         | CWS review (hours to days)                                                                                |
| **Listing**          | [GitHub Releases](https://github.com/walletchan/walletchan/releases) | [Chrome Web Store](https://chromewebstore.google.com/detail/bankrwallet/kofbkhbkfhiollbhjkbebajngppmpbgc) |

### Two Zip Variants

CWS **rejects** uploads containing a `key` field in `manifest.json` (it assigns its own extension ID). The shipped `manifest.json` does not include `key`, so `pnpm zip` and `pnpm zip:cws` produce equivalent output today; the strip step in `scripts/strip-cws-keys.sh` is kept as a safety net in case `key` is ever re-introduced.

Both `zip` and `zip:cws` run `pnpm build` automatically — no need to build separately first.
Every ZIP command removes its exact same-version destination before invoking
`zip -r`; this is required because updating an existing archive would retain
stale hashed chunks that no longer exist in the current build.

### Trezor release boundary

Trezor is Chromium-only. Chrome bundles exact-pinned Connect 10 in the
background worker and uses Suite Web/Desktop for approvals. The hardware
offscreen document is Ledger-only. Firefox hides Trezor setup, substitutes
fail-closed background authority modules, removes Chrome-only assets and
scans final JavaScript for Trezor transport leakage. Cleanup of obsolete helper
paths remains a packaging safeguard against stale build contents.

Before publishing a Chrome build that exposes Trezor, attach the completed
emulator and representative physical-device matrix from [TREZOR.md](./TREZOR.md).
The store privacy disclosure must explain that user-initiated Connect/Sign
communicates with Trezor Suite Web (`suite.trezor.io`) or Suite Desktop's local
connection. Suite owns device discovery, approvals and its own privacy behavior;
WalletChan does not pin the Suite application release. WalletChan adds no
behavioral telemetry and never receives a PIN, passphrase, recovery phrase or
private key. Review [the dependency audit](./TREZOR_DEPENDENCY_REVIEW.md) when
changing the SDK or its pinned channel patch.

### Extension license and corresponding source

WalletChan browser-extension releases beginning with v4.0.0 are
GPL-3.0-only. The repository's other components remain under their own
licenses. Every Chrome and Firefox build automatically contains:

- `LICENSE.txt`: the complete GNU GPL version 3 text;
- `THIRD_PARTY_NOTICES.txt`: the exact `snarkjs@0.7.5` attribution and source;
- `SOURCE_CODE.txt`: the matching WalletChan release tag, build instructions,
  and exact `snarkjs` source location.

The GPL/`snarkjs` distribution decision is complete. Release packaging requires
the extension to be at least v4.0.0 and its matching `vX.Y.Z` source tag to be
public before distribution.

Releases through v3.19.0 keep the license that accompanied those copies; the v4
license does not revoke earlier grants.

## Release Process

### 1. Prepare a release PR, then tag the merged commit

`master` requires a PR, with no bypass actors, required approvals, or required
CI checks. Release version changes must follow this rule too.

**Do not run `pnpm release:patch`, `pnpm release:minor`, or `pnpm release:major`.**
The legacy `apps/extension/scripts/release.sh` ends with
`git push origin master --tags`, which is incompatible with PR-only protection.
Do not disable the ruleset or publish tags from an unmerged release branch.

1. Create a release topic branch from current `origin/master`.
2. Choose the next semantic version. Update `apps/extension/package.json`,
   `apps/extension/public/manifest.json`, and
   `apps/extension/manifest.firefox.json` together. Promote the populated
   `[Unreleased]` changelog into a dated version section. Refresh the lockfile
   if the package version change affects it.
3. Run the release checks documented below and generate fresh store artifacts
   with `pnpm zip:cws`. Do not reuse ZIPs from an earlier version.
4. Commit only the intended release files, push the topic branch, and open a PR
   targeting `master`. Keep local-only files out of the release.
5. After explicit merge authorization and the PR merge, return to `master` and
   fast-forward it. Verify the approved merged release commit contains the
   matching version, manifests, and changelog.
6. With explicit release authorization, create the `vX.Y.Z` tag on that verified
   merged commit and push only that tag. This triggers the release workflow
   below; it does not push changes directly to `master`.

**Store artifact rule:** Every extension version bump requires fresh Chrome and
Firefox ZIPs from `pnpm zip:cws`. Verify final upload artifacts match the merged
release source; rebuild if the merged source differs from the validated branch.

### 2. GitHub Actions builds the release

The repository Actions secret `VITE_DEFILLAMA_SEARCH_KEY` is required for
release packaging. The workflow passes it to both Chrome and Firefox builds
so dapp directory search is configured consistently with local store builds,
and fails before Chrome packaging if it is missing. The search key is embedded
in the distributed extension; keep its literal value out of source control.

The [release workflow](/.github/workflows/release.yml) triggers on `v*` tags and:

1. Builds the Chrome and Firefox ZIPs with `pnpm zip` and `pnpm zip:firefox`.
2. Generates `SHA256SUMS` for the exact final ZIPs.
3. Creates or resumes a draft release and uploads both ZIPs and the checksum file.
4. Requires exactly those three assets, downloads them again and checks every
   byte against the local build hashes. Rechecks the remote tag against the
   built source commit before publication.
5. Publishes the draft. Repository immutable releases must be enabled: GitHub
   locks the assets/tag and automatically signs a release attestation.
6. Requires the published release to report `immutable: true`, then runs
   `gh release verify` and `gh release verify-asset` for all three assets.

`.github/scripts/publish-release.mjs` owns this sequence. Release jobs are
serialized per tag. Draft lookup falls back to the paginated releases list
when GitHub's by-tag endpoint returns 404; it rejects multiple matches and
keeps other API errors fatal. The workflow checks out release tooling separately from
source, so a manual dispatch from master can use current publishing safeguards
while building an unchanged older tag. The publishing helper's fixture tests
run before dependency installation.

An administrator can enable and check the repository setting with:

```bash
gh api --method PUT repos/walletchan/walletchan/immutable-releases
gh api repos/walletchan/walletchan/immutable-releases
```

Enablement applies to future publications; existing published releases do not
become immutable automatically. The workflow token only needs `contents: write`;
it does not receive administration permissions or a permanent signing key.

After downloading release assets, users can verify them with a recent GitHub CLI:

```bash
gh release verify vX.Y.Z --repo walletchan/walletchan
gh release verify-asset vX.Y.Z ./walletchan-vX.Y.Z.zip --repo walletchan/walletchan
gh release verify-asset vX.Y.Z ./walletchan-firefox-vX.Y.Z.zip --repo walletchan/walletchan
sha256sum -c SHA256SUMS
```

The signed attestation binds the release tag, commit and asset digests. It is
release-integrity evidence, not a claim of reproducible builds or independent
build-provenance attestation. Published ZIPs cannot be replaced or extended;
corrections require a new version. Release titles and notes remain editable.

Release notes come from the matching version section in the root `CHANGELOG.md`,
with its full-changelog link. `.github/scripts/release-notes.mjs` extracts that
section; the workflow rejects missing/empty entries and tag/version mismatches.
To update an existing release's notes from the changelog:

```bash
node .github/scripts/release-notes.mjs v4.1.0 > /tmp/walletchan-release-notes.md
gh release edit v4.1.0 --repo walletchan/walletchan --notes-file /tmp/walletchan-release-notes.md
```

Users can download the zip from GitHub Releases and load it as an unpacked extension in developer mode.

### 3. Upload to Chrome Web Store

1. Create the fresh store zips for the bumped version (builds automatically):
   ```bash
   pnpm zip:cws
   ```
2. Go to the [CWS Developer Dashboard](https://chrome.google.com/webstore/devconsole)
3. Select the WalletChan extension
4. Upload `apps/extension/cws-zip/walletchan-vX.Y.Z.zip` (not the GitHub Release zip)
5. Fill in any release notes
6. Submit for review

Once approved, **CWS users** receive the update.

### Retry an unpublished tag or draft

The Release workflow also supports `workflow_dispatch` with an existing `tag`
whose release is missing or still draft. Dispatch it from `master` to use
current CI tooling while checking out and building the unchanged tagged source. The workflow verifies
the tag/version and commit, installs pinned Anvil and Playwright Chromium, runs
the full security suite, and requires a clean checkout before packaging. Do not
move a released tag to repair CI. The publisher refuses an already published
release without uploading or replacing anything. Retry packaging only while
missing or draft. If publication succeeded but the final verification step
failed, rerun the verification commands above; do not rebuild or republish.

```bash
gh workflow run release.yml --ref master -f tag=vX.Y.Z
```

### Manual release (optional)

The one-off `Recover v4.1.0 release` workflow builds the original Chrome release
commit `2dda76fd6485d56bc23a8089c13e72e6a6c6bd88` without moving `v4.1.0`.
Its test-only patch corrects three stale Swap labels and records the frozen
snapshot's line counts (executionRoutes 132, pendingRequests 241, settingsRegistry
456). These historical baselines do not relax current development budgets.
The full security suite runs, then the workflow restores the original tests and
requires a clean checkout before building both browser ZIPs. Source, manifests,
dependencies, and build scripts remain those of the original release commit.

If you need to create a release without the automated workflow:

```bash
pnpm zip        # builds + zips with `key` (for GitHub Release)
pnpm zip:cws    # builds + zips without `key` (for CWS upload)
```

Also build the Firefox release ZIP with `pnpm zip:firefox`. Use the shared
publisher from a checkout of the exact tagged source, with prepared release
notes and a Contents-write GitHub token:

```bash
GITHUB_REPOSITORY=walletchan/walletchan node .github/scripts/publish-release.mjs vX.Y.Z /path/to/release-notes.md
```

For historical source without this helper, use the current helper's absolute
path while keeping the tagged source checkout as the working directory. Never
publish an empty release first: all assets must be verified while still draft.

## GitHub Releases (Sideloading)

GitHub Releases provide a ZIP file for users who want to sideload the extension in developer mode. This is useful for beta testing or trying out the extension before it's approved on CWS.

### How to install from GitHub Release

1. Download `walletchan-vX.Y.Z.zip` from [GitHub Releases](https://github.com/walletchan/walletchan/releases)
2. Extract the zip
3. Go to `chrome://extensions` → enable Developer mode
4. Click "Load unpacked" → select the extracted folder
5. To update: download the new zip, extract, and click the refresh icon on `chrome://extensions`

### Chrome CRX Sideloading Restrictions

Chrome **blocks enabling sideloaded CRX extensions** that aren't from the Chrome Web Store. Dragging a `.crx` file into `chrome://extensions` will install it, but Chrome disables it with the warning: _"This extension is not listed in the Chrome Web Store and may have been added without your knowledge."_

This is why we only distribute ZIP files (for unpacked loading) and not CRX files on GitHub Releases. CRX-based auto-update only works for enterprise/managed installs deployed via group policy (which supplies its own `update_url` via policy, not via the manifest).

### Version Flow

```
Release topic branch
  → update version, manifests, and changelog
  → validate and open a PR targeting master
  → merge with explicit authorization
  → tag the verified merged release commit
  → push only the release tag
  → GitHub Actions builds and publishes release ZIPs
```

### Update XML Endpoint

The website still serves `update_url` XML at `https://walletchan.com/api/extension/update.xml` for any enterprise installs using the CRX + policy approach. This endpoint fetches the latest GitHub Release version dynamically.

```bash
curl https://walletchan.com/api/extension/update.xml
```

Should return XML with `appid='gmfimlibjdfoeoiohiaipblfklgammci'` and the latest version.

## One-Time Setup (Already Done)

Reference for if signing key or infrastructure needs to be recreated.

### 1. Generate signing key

```bash
openssl genrsa -out walletchan.pem 2048
```

### 2. Get extension ID

Calculate the extension ID from your signing key:

```bash
node -e "
const crypto = require('crypto');
const fs = require('fs');
const pem = fs.readFileSync('walletchan.pem', 'utf8');
const key = crypto.createPrivateKey(pem);
const pubKey = crypto.createPublicKey(key).export({ type: 'spki', format: 'der' });
const hash = crypto.createHash('sha256').update(pubKey).digest();
const id = Array.from(hash.slice(0, 16))
  .map(b => String.fromCharCode((b >> 4) + 97) + String.fromCharCode((b & 0xf) + 97))
  .join('');
console.log(id);
"
```

### 3. Get public key for manifest.json

Extract the public key to set as the `key` field in `manifest.json`:

```bash
node -e "
const crypto = require('crypto');
const fs = require('fs');
const pem = fs.readFileSync('walletchan.pem', 'utf8');
const key = crypto.createPrivateKey(pem);
const pubKey = crypto.createPublicKey(key).export({ type: 'spki', format: 'der' });
console.log(pubKey.toString('base64'));
"
```

### 4. Add GitHub Secrets

In the repository settings, add:

- `EXTENSION_SIGNING_KEY`: Base64 encoded .pem file
  ```bash
  base64 -i walletchan.pem | pbcopy  # macOS
  base64 -w 0 walletchan.pem         # Linux
  ```

### 5. Add website environment variable

Add to your website deployment (Vercel, etc.):

```
EXTENSION_ID=gmfimlibjdfoeoiohiaipblfklgammci
```

This is the **self-hosted** extension ID (from step 2), since only CRX-installed users hit the update endpoint.

### 6. Secure backup

Store the `walletchan.pem` file in a password manager. This key is the extension's identity for self-hosted distribution — losing it means self-hosted users won't receive updates.

## Backward Compatibility & Storage Migrations

Chrome extensions auto-update silently. Users cannot choose to stay on an old version. Every release must work seamlessly for users on **any** previously released version.

> **Full storage key reference:** See [`STORAGE.md`](./STORAGE.md) for every key, its shape, which files touch it, and what each version expects.

### How migrations work

`background/composition/lifecycle.ts` registers `chrome.runtime.onInstalled`
through `background/lifecycle/installUpdate.ts`. On `reason === "update"`, that
lifecycle invokes `accounts/legacyMigration.ts`'s
`migrateFromLegacyStorage()`. As a safety net, `App.tsx` also calls the
`migrateFromLegacy` message handler if it detects no accounts on load. Both
paths share the wallet secret-operation lock and re-read inside it, so
concurrent invocations remain one idempotent migration rather than committing
mismatched account IDs.

### Rules for storage changes

1. **Never remove or rename a storage key without a migration.** If you rename `foo` to `bar`, you must read `foo`, write `bar`, and keep `foo` for at least one release cycle.
2. **Never change the shape of stored data without handling the old shape.** If `accounts` gains a new required field, set a default for entries that lack it.
3. **Migrations must be idempotent.** They can run more than once (onInstalled + App.tsx fallback). Always check if already migrated before writing.
4. **Migrations must not require the wallet to be unlocked.** `onInstalled` fires before the user opens the popup. Only use data from `chrome.storage` (no decryption, no cached passwords).

### Adding a new migration

1. Write an idempotent migration in its owning domain (or in
   `background/lifecycle/installUpdate.ts` only for a small public-settings
   migration). Never add migration logic to the `background.ts` entrypoint:
   ```ts
   async function migrateXxx(): Promise<boolean> {
     // Check if already migrated — exit early
     // Read old format
     // Write new format
     // Return true if migrated, false if skipped
   }
   ```
2. Inject it through `background/composition/lifecycle.ts` and call it from the
   focused `onInstalled` `"update"` lifecycle.
3. Add a fallback call from `App.tsx` init if needed (for cases where the service worker was inactive during install).
4. Add a message handler gated with `isExtensionPage(sender)` if the fallback needs it.

### Migration history

| Version | Migration                                                               | What it does                                                                                                                                                                                                                                     |
| ------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| v1.0.0  | `migrateFromLegacyStorage`                                              | Creates `accounts` array + `activeAccountId` from legacy `address` / `encryptedApiKey` storage (v0.1.1/v0.2.0 had no multi-account system). Current code serializes the update/UI fallback race and repairs stale or missing active IDs left by older builds. |
| v1.0.0  | Vault key (on first unlock)                                             | `authHandlers.ts` auto-migrates `encryptedApiKey` → `encryptedVaultKeyMaster` + `encryptedApiKeyVault`                                                                                                                                           |
| v1.3.0  | Private key vault-key encryption (on first unlock with master password) | `authHandlers.ts` auto-migrates `pkVault` entries from password encryption (`salt !== ""`) to vault-key encryption (`salt === ""`). At that release, seed phrases remained master-password encrypted in V1 `mnemonicVault`; their derived signing keys lived in `pkVault`. Current code still reads that V1 format, while explicit biometric setup can atomically convert it to the V2 dedicated-mnemonic-key format described below. Enables agent password to sign transactions. Idempotent, dual-format support maintained for private keys. |
| v3.2.0  | None (additive only)                                                    | `selectedThemeId` added to `chrome.storage.local`. Absence resolves to default `"bauhaus"`, so legacy users see no change. No migration code required. See `_docs/THEMING_PRD.md`.                                                              |
| v3.17.0 | Fresh-install theme initialization                                      | New installs write `selectedThemeId: "midnight"` before onboarding opens. Updates do not write the key, and missing/invalid values still fall back to `"bauhaus"` so existing installs are not auto-changed. No storage shape change.          |
| next    | Deferred onboarding seed backup                                       | `seedGroups[*].backupPending?: true` is optional non-secret metadata set only for newly generated onboarding wallets. Existing/imported groups omit it; no eager migration or ciphertext rewrite. Verify reminder persistence across lock/restart and exact-group removal after master-authorized confirmation. |
| next    | Transactional onboarding + lazy/authenticated key hardening             | Fresh setup writes the additive, non-secret `onboardingInitialization` marker before any wallet material. Missing is normal for existing users; a complete wallet is never rolled back because marker cleanup failed, while an owned/abandoned incomplete setup can be removed safely. `passkeyUnlock` is created only after explicit biometric setup. Missing data means biometric unlock is disabled. V1 passkeys remain readable; passkey setup atomically adds the V2 dedicated-key mnemonic vault and authenticated key check, while ordinary password unlock does not rewrite V1 phrases. A partial older `encryptedVaultKeyMaster` + legacy `encryptedApiKey` state converts on the next master unlock, while passkey/agent unlock fails clearly until then. Missing/invalid `autoLockTimeout` becomes the finite 15-minute default; an exact stored `0` remains explicit Never. Browsers without native `storage.session` proactively delete old fallback password-recovery halves and keep Never sessions in memory only; the cleanup also removes stale local fallback ciphertext after a browser later gains native session support without disrupting a valid current native session. Wallet reset rotates `walletConnectStorageNamespace` so replacement wallets cannot inherit SDK sessions, and clears bounded encrypted `sponsoredTransferIntents` retry state. Optional pending-request authority/tag fields and `txHistory.broadcastUncertain` are additive; old stored rows remain decodable and routes fail closed rather than guessing missing authority. No install-time secret decryption or destructive key-format migration is required. Reset, passkey removal, and master-password change clear the passkey wrapper. |

### Local reputation snapshot updates (next)

This change adds only the disposable `walletchan-reputation-v1` IndexedDB cache.
Existing wallet keys, permissions, and pending request shapes are unchanged;
no eager migration or unlock is needed. Refresh packaged snapshots with
`pnpm --filter @walletchan/extension exec tsx scripts/sync-reputation-snapshots.ts`
before packaging. Validate their schemas/revisions, empty/corrupt/stale caches,
first-run offline coverage, worker restarts, and local connection checks with
zero hostname/search/favicon egress. Compare the candidate against the actual
latest released Chrome ZIP in a disposable profile, setting
`EXTENSION_QA_BASELINE_VERSION` to that release. Backend legacy endpoints remain
available for older clients; do not retire them with this release.

### Testing an update locally

Use a disposable browser profile with synthetic accounts. Never delete credential
or vault keys from a real wallet to simulate an older version: doing so can
remove the only wrapper that recovers its keys.

Extract the released `v4.2.0` Chrome ZIP in a separate temporary directory (or
build that tag), and build the candidate normally with `pnpm build:extension`.
Then run:

```bash
EXTENSION_QA_BASELINE_BUILD=/absolute/path/to/v4.2.0/build \
  pnpm --filter @walletchan/extension qa:extension:upgrade
```

The runner creates encrypted records through the released background handlers,
then updates a copy of that extension in the same Chromium profile and origin.
The temporary copies share a disposable public identity key; only the candidate
copy receives a synthetic version bump and an update-event observer. Repository
manifests and the user's browser are untouched.
It checks the actual update lifecycle, repeats a restart and update hook,
verifies local/sync records and IndexedDB history, and exercises master/agent unlock, local signing,
master-only recovery, and an existing pending request returning after unlock.
Both explicit Never and 15-minute auto-lock settings, full-size Unicode personal
messages, and the exact intended Base/Sepolia/Tempo default-RPC replacements are
covered; custom endpoints and all other settings must remain equal. Set
`EXTENSION_QA_BASELINE_VERSION` explicitly when testing an older release. Public
Ledger/Safe metadata is preserved; this is not a hardware or Safe execution test. Bankr ownership verification uses a local fixture signer.
All profiles are removed in `finally`; no transaction is broadcast.

Frozen older vault/passkey fixtures and migration tests additionally cover legacy
formats without deleting real data. See `tests/vault/legacySecretUpgradeFixtures.test.ts`,
`tests/passkey/upgradeFixtures.test.ts`, `tests/accounts/legacyMigration.test.ts`,
and `tests/auth/legacyApiUnlockCompatibility.test.ts`.

### Pre-release checklist (storage)

Before every release that touches `chrome.storage`:

- [ ] List all storage keys added, removed, or changed
- [ ] For each change: does a user on the previous release have data in the old format?
- [ ] If yes: is there a migration that converts old → new?
- [ ] Is the migration idempotent and does it run without the wallet being unlocked?
- [ ] Test the upgrade path locally using the steps above

## Security Notes

- **Never commit the .pem file** to the repository (it's in `.gitignore`)
- The website API caches GitHub responses for 5 minutes to avoid rate limits
- CWS publishing info and permission justifications are in `CHROME_WEBSTORE.md`

### Sepolia default RPC compatibility (next release)

Ethereum Sepolia now defaults to the live-verified PublicNode endpoint. The shared
network normalizer upgrades only exact saved copies of the retired shipped dRPC
default; background reads work before the UI opens, and the existing locked
`ensureNetworksInfo` path persists the change once. This changes no key or record
shape and needs no secret access or eager install-time migration. Check trailing
slashes, old chain-name aliases, custom RPC preservation and repeated startup.

### Bunker notification-index compatibility

The additive safeBunkerPendingV1 key holds only account/request IDs and creation
time. Older journals remain readable without migration or ciphertext changes.
On the next authenticated pending-request load, synchronizeBunkerPendingIndex
reconstructs the index under the owning domain lock and skips unchanged writes.
Before first unlock, the existing unsigned inbox still contributes to the badge.
Check missing-index repair twice, unchanged encrypted journal bytes, inbox/index
deduplication, badge persistence while locked, removal after submission/rejection,
account deletion and reset cleanup. Never use notification hints for authority.

Bunker history rotation metadata is additive and optional: older rows render
without the card until unlocked journal reconciliation backfills public
addresses and indices from each operation's review. No install-time seed
access or encrypted-journal rewrite is needed.

Bunker pending-deployment checks: verify an unsigned preparation adds no account;
a broadcast attempt publishes a selectable pending account and both Activity rows.
Lock/restart preserves it without permitting owner execution. A mined success
updates both rows; canonical three-confirmation verification clears pending state
without stealing the selected account. Missing history repairs idempotently. Check
reverted/uncertain submission, exact retry, gas payer history attribution and old
confirmed accounts with no deploymentPending field.


## Safe Bunker release checks

Current behavior is specified in
[SAFE_BUNKER_IMPLEMENTATION.md](./SAFE_BUNKER_IMPLEMENTATION.md) and
[SAFE_BUNKER_DERIVATION.md](./SAFE_BUNKER_DERIVATION.md). No dedicated-phrase alpha
reader, dual derivation fallback or automatic conversion exists. Do not silently
wipe user data or advertise current discovery as recovery of incompatible alpha
identities. Ordinary released mnemonic/account/auth data remains data-preserving.

Before releasing Bunker changes:

- Audit source-group retention, zero-EOA derivation/backup, password/passkey
  hydration, reset/onboarding ownership and current storage formats in STORAGE.md.
- Preserve master-only Bunker operations; do not infer authority from an unlocked
  general key, notification index, initial public snapshot or a UI checkbox.
- Run Bunker identity/runtime/history tests, account/auth/request/Safe regressions
  appropriate to the change, UI checks, typecheck and full pnpm build:extension.
  Disposable Anvil tests prove synthetic behavior, not all public RPC networks.
- Manually accept create/import/shared backup, manual Find/Add existing, same-page
  deployment, both Activity histories, per-account default payer, exact retry,
  owner recovery/removal, lock/restart and network restrictions. Physical Ledger
  approval/rejection needs device QA. Do not claim an unimplemented Trezor path.
- Preserve encrypted deployment evidence and exposure journals when removing
  display surfaces or Activity rows. Explicit account removal deletes its Bunker
  records; last-source-account removal clears the phrase/group too. Verify both
  removal orders with mixed regular/Bunker accounts and Bunkers across chains.
  No extra recovery-details backup is required.
- Verify canonical onchain reverts show the red Home rotation shortcut and badge,
  survive reload/lock, permit a new request with the same n+1, and clear only after
  successful confirmed spending or manual rotation. Check multiple accounts,
  approval-count coexistence, failed Activity/bundle receipts and index repair.
- Disclose chain/infrastructure restrictions and incompatible-alpha limitations.
  Do not downgrade to a build unaware of the current identity/journal keys.

safeBunkerBindingsV2 stores public source/chain references; safeBunkerJournalsV2
stores encrypted operations/exposure and operational deployment evidence. Source
phrases and backup reminders remain in the ordinary mnemonic/seed-group lifecycle.
This documentation cleanup does not migrate storage or publish a release.

### Safe Bunker ERC-4337 release checks

- Deploy the Safe-aware Pimlico proxy before enabling the matching extension.
- Verify module/setup/EntryPoint runtime pins on each target chain.
- Verify module-required v3 deployment, rediscovery, import and restart/recovery;
  module-free Bunkers have no supported compatibility or upgrade path.
- Run Safe Bunker, shared fee-payment, proxy and account/auth/hardware regressions.
- Verify five earlier signed attempts cannot starve a later recovery, including
  RPC errors and restart of the persisted reconciliation cursor. Exercise shared
  calldata boundaries and legacy inbox rejection with failed result delivery,
  stale handoff and agent rejection. Old journals/inboxes without the new optional
  cursor/rejection fields remain readable without eager migration. Rollback must
  preserve support for those additive fields; no released wallet key is replaced.
- Verify orphaned import/expiry anchors recover only through master-authorized
  confirmed proof replacement and explicit rotation; preserve signature evidence
  and reject a moving/mismatched proof without writes. Exercise byte-limited
  journals below ninety records through queue, review, signing and settlement,
  retaining unresolved signatures, pending delivery and recovery headroom.
- Complete live Pimlico native/ERC-20 billing acceptance and Ledger/Trezor device
  QA. Disposable-node and mocked-provider results do not replace those checks.
- Rollback must retain the new optional journal fields and required module
  configuration; an older binary that rejects the module is not a safe rollback.

### Signature-history upgrade verification

For the additive history v4 schema, verify older databases upgrade without changing
transaction/asset-transfer records. Missing signature stores/data are normal on
older installs. Sign a message after unlock, restart/reunlock and verify the
encrypted entry can still be read. Confirm password change preserves readability,
transaction-history clear preserves signatures, signature clear preserves coverage
state, and full wallet reset clears all three signature stores. Verify shared account
metadata is counted once, retained while referenced and removed on final
prune/discard/clear. Export schema v2 groups signatures under account ID with
address/type once. This feature has no released older signature format: local
development data has already been normalized; the temporary converter and UI
route have been removed. Recording has no retroactive off-chain backfill. Check
JSON export in Chromium and Firefox; real Ledger/Trezor signing remains a device QA gate.

### Per-tab account selection migration

Verify an old `storage.sync.tabAccounts` map near 8 KiB copies to local storage
without changing the selected account for any tab. Local presence, including an
empty map, is the migration commit marker; the old sync copy is read-only for one
release cycle. Test reload and update, repeated migration, copy failure (legacy
source preserved), subsequent local edits, and reset/onboarding removal of both
areas. No credential or vault migration is involved.

Bunker swap-history metadata is additive and optional. Verify journals without
swapMeta still load, new metadata survives authenticated restart/compaction, and
history repair is idempotent. Older swaps that never retained the pair cannot
be reconstructed as swaps from arbitrary CALLs or receipt transfers alone.

### Bunker Send/staking parity reload checks

The optional encrypted Bunker `transferMeta` and `nativeMax` journal fields need
no eager migration. Reload checks should include an old journal without them,
new native/ERC-20 Send Activity rows, and a native MAX request with self-paid
ETH, an existing EntryPoint deposit, an EOA payer, and an ERC-20 fee token. Verify
the exact adjusted amount before confirming. Check Base staking approval/deposit,
redeem and claim via the Bunker confirmation, plus non-Base blocking. Deployment
maximum fees should show fiat when the native-price transport succeeds. Browser
and real-device acceptance remain separate from automated no-device regressions.

### Bunker review restoration acceptance

Reload/lock a pending in-wallet swap and verify the normal swap overview and
fresh price-impact acknowledgement and no refresh button on a healthy review.
Use error Retry to refresh an expired route: the old unsigned
request must be rejected before a new firm quote/review; a request signed in
another window must stay on status/recovery. Group then separate Send/Swap
requests and verify metadata/context survive; grouped swaps must require
separation for review. Delete a remembered EOA payer and verify self fallback,
including an unsigned stale review. Exercise native MAX with custom calldata
using self/native, self/ERC-20 and EOA gas payment. Existing journals without the
new optional context/member fields must still decode; unsigned legacy swaps
without refresh inputs show recreation guidance.

### Safe Bunker onboarding acceptance

Check Import or connect → Import → Safe Bunker separately from normal Seed
Phrase import. A valid original phrase should lead to password, automatic
existing-Bunker discovery, chain selection and normal success/open-wallet.
Verify no EOA or deployment transaction is created. Test no results, partial RPC
failures, incorrect phrases, password validation, Retry, cancellation and lock
before/during discovery. With multiple selected networks, a later failure must
preserve already imported accounts and offer explicit completion. Close/reload
before account commit to exercise owned initialization recovery; after commit,
Bunker-only setup must remain configured with its phrase/binding/journal intact.
Existing seed/private-key/Bankr/Safe/Ledger/Trezor/view-only onboarding must retain
its previous behavior; hardware acceptance remains manual.

### Base default RPC compatibility

Base uses the official `https://mainnet.base.org` public endpoint. Exact saved
copies of `https://base.drpc.org` (including trailing slashes) use the existing
shared default normalization and idempotent `ensureNetworksInfo` persistence.
Distinct custom endpoints and visibility settings remain intact; no key or
record shape changes. Verify fresh settings, saved defaults and custom RPCs.

### Tempo mainnet RPC compatibility

Tempo mainnet (4217) uses `https://rpc.tempo.xyz`. Exact saved Presto URLs
(`https://rpc.presto.tempo.xyz`, including trailing slashes) upgrade through the
shared default normalizer and existing idempotent persistence. Custom RPCs
and Tempo Moderato testnet (42431) remain unchanged. No storage shape changes.
