# Storage Key Reference

Complete reference of every `chrome.storage` key used by WalletChan. Consult this before any release that touches storage — see [PUBLISHING.md](./PUBLISHING.md) for the migration rules and pre-release checklist.

## Modifying Storage Safely

**CRITICAL**: Chrome extensions auto-update silently — users on ANY previous version will receive new code. Before adding, removing, renaming, or changing the shape of ANY `chrome.storage` key, you **MUST**:

1. Read this file in full — know every key, its shape, and which version introduced it.
2. Read [`PUBLISHING.md`](./PUBLISHING.md) — migration rules, how to write an idempotent migration, and the pre-release storage checklist.
3. Write an idempotent migration in the owning domain and register it through
   `background/composition/lifecycle.ts` / `background/lifecycle/installUpdate.ts`
   if old users would break without one. Never put migration logic in the
   `background.ts` entrypoint.
4. Update this file with any new/changed keys and their version.

Failure to do this **will brick the extension** for existing users (they get stuck in an onboarding loop or lose data).

### Audit checklist for any storage change

1. **Audit ALL read AND write paths** — grep for the storage key name (e.g. `encryptedApiKey`, `encryptedApiKeyVault`).
2. **Check every file** that touches the data — follow focused background routers,
   lifecycle composition, owning repositories, and any renderer settings that
   save directly. Common mistake: updating reads but missing a write path in a
   different domain.
3. **Trace user-reported anomalies** all the way to a write path — don't dismiss them; a weird value usually points at a storage/migration bug.

### Key Storage Locations (API key encryption)

| Key                       | Purpose                                           |
| ------------------------- | ------------------------------------------------- |
| `encryptedApiKeyVault`    | API key encrypted with vault key (current format) |
| `encryptedApiKey`         | API key encrypted with password (legacy format)   |
| `encryptedVaultKeyMaster` | Vault key encrypted with master password          |

Rule: check `cachedVaultKey` to determine which system is active before saving API keys.

---

## chrome.storage.local

Safe proposal records additionally accept optional `executionAt` milliseconds
for Activity timing. Receipt reconciliation enriches it from the inclusion
block (receipt observation time if that lookup fails); imported executions use
the service execution date. Missing remains valid for released records, which
use local executor preparation time or stable creation time. Sync `updatedAt`
is never used as an execution timestamp. This is
additive display metadata; no migration or proposal-hash change is required.

Persists across extension restarts. Wallet-scoped keys and transient prefixes
are cleared by manual reset through the stable
`apps/extension/src/chrome/walletResetStorage.ts` facade over
`chrome/storage/resetManifest.ts`;
other app preferences persist until changed by the user. Non-critical metadata
and image caches are pruned through the stable
`apps/extension/src/chrome/storageCachePruner.ts` facade; pure policy lives in
`chrome/storage/cachePolicy.ts` and ordered effects in
`chrome/storage/cachePruner.ts`. It runs on service-worker startup and every 6
hours in addition to normal read-time TTL checks.

### Encryption & Vault Keys

| Key                       | Shape                               | Description                                                                                                                         | Introduced |
| ------------------------- | ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| `encryptedApiKey`         | `{ ciphertext, iv, salt }` (base64) | API key encrypted directly with password via PBKDF2 + AES-256-GCM. **Legacy format** — only writable before `encryptedVaultKeyMaster` exists; post-migration callers must use `encryptedApiKeyVault`. | v0.1.0     |
| `encryptedApiKeyVault`    | `{ ciphertext, iv }` (base64)       | API key encrypted with the vault key (no salt — key is raw). **Current format.**                                                    | v1.0.0     |
| `encryptedVaultKeyMaster` | `{ ciphertext, iv, salt }` (base64) | Vault key encrypted with the master password. Presence of this key means vault key system is active.                                | v1.0.0     |
| `encryptedVaultKeyAgent`  | `{ ciphertext, iv, salt }` (base64) | Vault key encrypted with the agent password. Only exists when agent password is enabled.                                            | v1.0.0     |
| `agentPasswordEnabled`    | `boolean`                           | Whether agent password is set up.                                                                                                   | v1.0.0     |
| `passkeyUnlock`           | V1: `{ version: 1, rpId: "extension", credentialId, prfSalt, wrappedVaultKey, createdAt, lastUsedAt? }`; V2: `{ version: 2, rpId: "extension", credentialId, prfSalt, wrappedVaultKey, wrappedMnemonicKey, mnemonicKeyId, createdAt, lastUsedAt? }`; or `null` | Optional local-only passkey/biometric wrappers. V1 wraps only the general vault key and remains readable for existing users. V2 derives purpose-separated `vault` / `mnemonic` wrapping keys from the WebAuthn PRF output and wraps both the general vault key and the dedicated mnemonic key. The master password and PRF output are never stored. Cleared only after verified removal, master-password rotation, or reset. | next       |
| `privacyVault`            | `{ version: 1, keyId, revision, createdAt, derivation, masterWrappedKey?, passkeyWrappedKey?, keyCheck, recovery }` | Local-only Privacy Pools recovery vault. At least one wrapper is required. `recovery` is `null` until first eligible Private-mode entry, then contains one 12-word BIP39 phrase encrypted by a dedicated random privacy key with key-ID-bound AES-GCM AAD. Normal setup stores independent main-password and passkey wrappers. An existing biometric factor that predates Shield may create a passkey-only empty scaffold on its next assertion so Private-mode initialization needs no password; password rotation or verified factor removal adds the master wrapper before deleting the passkey wrapper. Agent/general/mnemonic keys cannot decrypt it. The exact decoder rejects unknown fields, malformed base64, wrong cryptographic sizes, wrapper-free records, and oversized ciphertext. | next |
| `privacyRecoveryBackup`   | `{ version: 1, keyId, verifiedAt }` | Non-secret marker written only after explicit main-password reveal or successful phrase restore. `keyId` binds it to the exact current privacy identity. It never stores the phrase, an encrypted phrase, or a key capability. | next |
| `sessionEncKey`           | `string` (base64 32-byte AES key)   | Local half of native "Never" restoration. Pairs with exactly one memory-backed `encryptedSessionPassword` or `encryptedSessionVaultKey`; removal is attempted first on lock/session clear/reset and, after recovery proofs, before a passkey or agent-factor removal commit. If key removal fails but the session half is cleared, the remaining random key is non-restorable cleanup residue. Failure to remove this half before factor removal preserves the factor. Never written by the compatibility fallback when the native API is absent. | v1.0.0; passkey capability next |

**Encryption chain (current):** password → PBKDF2 → decrypts `encryptedVaultKeyMaster` → general vault key → decrypts `encryptedApiKeyVault` and `pkVault`. V2 `mnemonicVault` uses a separate random mnemonic key: the master password wraps it in `mnemonicVault.masterWrappedKey`, while a V2 passkey wraps it independently in `passkeyUnlock.wrappedMnemonicKey`. `privacyVault` uses a third independent random key with at least one master or purpose-separated passkey wrapper; normal setup stores both. Agent passwords and the general/mnemonic keys cannot decrypt either recovery domain. Seed-phrase reveal and the explicit Settings Shield-phrase reveal both require current main-password verification; ordinary Shield routes never receive either phrase.

### Accounts

| Key             | Shape                                                          | Description                                                                                                                                                                                                                          | Introduced |
| --------------- | -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------- |
| `tabAccounts` | `Record<number, string>` | Device-local per-tab account IDs owned by `accounts/tabSelectionRepository.ts`. Migrated by copying the released sync map before first use; a present local map (including empty) always wins. Legacy sync data is read-only and retained for one release cycle. The tab lifecycle removes closed/unscoped entries. Wallet reset/onboarding cleanup removes both areas. No addresses, keys or signing authority are stored here. | next |
| `accounts`      | `Account[]` — base `{ id, type, address, displayName?, createdAt }`; Ledger/Trezor add `{ deviceId, hdPath, hdIndex }` | All account metadata. Types: `bankr`, `privateKey`, `seedPhrase`, `ledger`, `trezor`, `impersonator`, `safe`. Hardware fields are public address/device-derivation metadata and never include a private key, transport path, PIN, passphrase, or session. Trezor rows pass an exact codec at the account-repository read boundary; malformed or extra secret-like fields fail closed. A `safe` row is non-secret and its verified chain-scoped authority lives in `safeAccounts`. Array order is the user-defined display order used by the wallet account picker and dapp connection selector. These account types are additive and need no migration. | v1.0.0; Ledger/Safe/Trezor next |
| `ledgerDevices` | `Record<deviceId, { label, model, addedAt }>` | Local-only public Ledger display metadata. `deviceId` is the lowercase canonical Ethereum address derived at `m/44'/60'/0'/0/0`, not a transport identifier or secret. Removing the last account for a device removes its entry; reset removes the whole key. Missing on older installs is normal, so no migration is required. | next |
| `trezorDevices` | `Record<deviceId, { label, model, addedAt }>` | Exact-decoded local-only public Trezor display metadata. `deviceId` is the lowercase canonical Ethereum address derived at `m/44'/60'/0'/0/0` inside the selected passphrase wallet, not a transport identifier or proof of authority. Label/model are bounded and control-character-free. Removing the last account for a device removes its entry; onboarding rollback and reset remove the whole key. Missing on older installs is normal, so no migration is required. | next |
| `safeAccounts` | `{ version: 1, records: SafeAccountRecord[] }` | At most 100 imported Safes. Each record binds one `safe` account ID/address to at most 100 chain-scoped, exact-block snapshots containing canonical singleton/version, owners, detected contract owners, threshold, nonce, modules, guard, fallback handler, service state, display-only capability, and configuration epoch. Decimal integers are strings. Reads are strictly decoded and malformed authority state fails closed. Account and metadata writes share the wallet-secret storage lock so they cannot diverge. | next |
| `addressContacts` | `{ address: \`0x${string}\`; label: string }[]` | Optional local-only EVM contact book in exact user display order. Addresses are unique case-insensitively, labels are bounded to 64 characters, and absence/malformed entries resolve to an empty sanitized list. Additive; no migration required. | next |
| `seedGroups`    | `SeedGroup[]` — `{ id, name, createdAt, accountCount, backupPending?: true }`        | Metadata for BIP39 seed groups. Fresh-wallet creation sets optional `backupPending: true` in the initial group write; explicit master-authorized backup confirmation removes it. Imports and older groups omit it. Rename/count writes preserve it; removal/reset clears the group. This additive non-secret field needs no migration.                                                                                                                                                                                      | v1.0.0     |
| `pkVault`       | `{ version: 1, entries: [{ id, keystore }] }`                  | Encrypted private keys. `id` matches account ID. Keystore is AES-256-GCM encrypted with vault key (`salt === ""`) or password (`salt !== ""`). `vault/recordCodec.ts` accepts only this released version, at most 10,000 entries, IDs of 1–512 characters, 12-byte IVs, bounded ciphertext, and either an empty or 16-byte salt. Structurally valid duplicate IDs remain read-compatible, but every mutation/save/migration preparation rejects them with zero writes. Migration to vault-key encryption happens on first master unlock (v1.3.0+); there is no key/schema migration here. `vault/repository.ts` owns IO and root `vaultCrypto.ts` remains a compatibility facade. | v1.0.0     |
| `mnemonicVault` | V1: `{ version: 1, entries: [{ id, keystore: { ciphertext, iv, salt } }] }`; V2: `{ version: 2, keyId, revision, masterWrappedKey, keyCheck?, entries: [{ id, keystore: { version: 2, scheme: "mnemonic-key", ciphertext, iv } }] }` | Encrypted seed phrases keyed by seed-group ID. V1 password-encrypted entries remain readable and are left unchanged for password-only users; the short-lived transitional V1 `salt === ""` shared-vault format is read-only compatible. V2 entries use a dedicated mnemonic key with per-group AES-GCM AAD. `keyCheck` is an authenticated fixed marker written by current V2 setup so independently wrapped keys can be matched even while `entries` is empty; it is optional only to read early pre-release V2 records. Passkey setup atomically converts V1 to V2 (even when empty), stores the master wrapper with the vault, and stores the independent passkey wrapper in `passkeyUnlock`. | v1.0.0; V2 next |

### Onboarding Initialization

| Key | Shape | Description | Introduced |
| --- | --- | --- | --- |
| `onboardingInitialization` | `{ version: 1, id: string, startedAt: number }` | Non-secret transaction marker for fresh-wallet setup. It is written before the first credential/account commit, binds every setup mutation to one onboarding surface, blocks a second live surface, and is removed only after the wallet is structurally complete. The owning surface may roll back an incomplete setup immediately; an abandoned marker becomes recoverable after 15 minutes. A complete wallet always wins over stale marker cleanup, so cleanup failure cannot erase committed keys. Missing on older installs is normal. Reset treats it as wallet-scoped state. | next |

### Transaction & Request State

| Key                        | Shape                                                                                    | Description                                                                | Introduced |
| -------------------------- | ---------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- | ---------- |
| `pendingTxRequests`        | `PendingTxRequest[]` — `{ id, tx, origin, favicon, chainName, timestamp, accountId?, accountAddress?, accountType?, bankrCredentialTag?, tabId?, frameId?, senderOrigin?, walletConnect? }` | Pending transaction requests awaiting user confirmation. No age-based expiry. New Bankr rows bind to a non-secret SHA-256 tag of the encrypted credential generation; old Bankr rows without it fail closed. | v0.1.0; tag next |
| `pendingSignatureRequests` | `PendingSignatureRequest[]` — `{ id, signature, origin, favicon, chainName, timestamp, accountId?, accountAddress?, accountType?, bankrCredentialTag?, tabId?, frameId?, senderOrigin?, walletConnect? }` | Pending signature requests awaiting user confirmation. No age-based expiry. Uses the same optional Bankr generation and exact transport binding as transactions. | v1.0.0; tag next |
| `pendingBatchTxRequests`   | `PendingBatchTxRequest[]` — `{ id, params, origin, favicon, chainName, chainId, timestamp, accountType?, accountId?, accountAddress?, bankrCredentialTag?, tabId?, frameId?, senderOrigin?, requestChainId?, walletConnect? }` | Pending ERC-5792 `wallet_sendCalls` bundle requests awaiting user confirmation. No age-based expiry. New entries pin account and transport; Bankr rows also pin the current encrypted-credential generation. Optional fields preserve storage compatibility, but missing security bindings fail closed at confirmation. | next |
| `pendingUserOperations` | `PendingUserOperation[]` — `{ version: 1, family: "transaction"\|"batchTransaction", txId, userOperationHash, sender, chainId, createdAt }` | Minimal non-secret ERC-4337 recovery records written immediately before broadcast from the locally computed EntryPoint v0.7 hash. A definite Pimlico rejection removes the record; an outcome-unknown response retains it without automatic resubmission. The service worker rechecks receipts on every startup and removes the record only after an independently fetched chain receipt contains the matching EntryPoint event and is mapped into transaction history/result storage or ERC-5792 bundle status. Missing on older installs means no pending operations, so this additive key needs no eager migration. Reset clears it with the rest of the wallet identity. Concurrent mutations are serialized and the list is bounded to 50 entries. | next |
| `safeProposals` | `{ version: 1, records: SafeProposalRecord[] }` | Bounded Safe proposal lifecycle records keyed by chain, Safe address, and `safeTxHash`. Stores immutable Safe transaction data, review/config binding, locally recovered EOA confirmations, visible unsupported confirmation types, service publication state, first-action effect claims, and optional provider/WalletConnect/ERC-5792 result route. A canonical same-nonce Safe self-call may carry `purpose: "rejection"`; an original cancelled by its confirmed execution records `rejectedBySafeTxHash`. `safeTxHash` and outer `transactionHash` are separate. During ambiguity-safe execution it may temporarily retain capped exact serialized outer-transaction bytes plus the validated private-key/seed executor binding and reviewed gas overrides until reconciliation reaches a terminal state. That binding repairs the executor's deterministic normal `txHistory` row after worker restart; Bankr, impersonator, and Safe account types are rejected. Absence is an empty repository; malformed records fail closed. | next |
| `safeSyncState` | `{ version: 1, lastSuccessfulSync: Record<string, number>, notificationMarkers: Record<string, number> }` | Non-authoritative per-Safe/chain last-success timestamps and bounded notification transition dedupe markers. A two-minute `chrome.alarms` task refreshes proposal state across MV3 worker suspension. It never grants signing or execution authority and can be safely rebuilt. | next |
| `pendingErc7715PermissionRequests` | `PendingErc7715PermissionRequest[]` — `{ id, origin, favicon, timestamp, chainName, chainId, request, permissionType, caveats, accountId, accountAddress, accountType, tabId?, frameId?, senderOrigin?, requestChainId? }` | Pending ERC-7715 `wallet_requestExecutionPermissions` prompts for WalletChan-supported permission types: native allowance, native periodic, native stream, ERC-20 allowance, ERC-20 periodic, ERC-20 stream, and token approval revocation. No age-based expiry. Entries are pinned to the local private-key/seed account selected at enqueue time; confirmation re-validates the pinned account and live EIP-7702 default delegate before signing. Injected and WalletConnect callers may provide the `id` used for `erc7715PermissionResult:{id}` so approval/rejection/explicit-invalidation can be delivered through storage instead of a long-lived MV3 response channel. `request.permission.justification?` may contain bounded site-provided display text; it is public metadata, not a caveat input. Additive; absence means no pending permission prompts. | next |
| `erc7715PermissionGrants` | `Erc7715PermissionGrant[]` — `{ id, origin, favicon, senderOrigin?, createdAt, expiresAt, status, revokedAt?, accountId, accountAddress, accountType, chainId, chainName, permissionType, request, response, caveats, delegation, typedData, contextHash }` | Active/history records for ERC-7715 approvals for WalletChan-supported permission types: native allowance, native periodic, native stream, ERC-20 allowance, ERC-20 periodic, ERC-20 stream, and token approval revocation. `response` is the ERC-7715 object returned to the dapp, including `context`, `dependencies`, and `delegationManager`; `request.permission.justification?` / `response.permission.justification?` may retain bounded public display text from the requesting site. `origin` is the authorization/listing scope; WalletConnect grants use `walletconnect:<topic>` here, while self-reported peer URL/name metadata may be stored as display-only `senderOrigin`. `delegation`/`typedData` preserve the WalletChan-constructed ERC-7710 delegation for audit/revoke flows. Active grant reads mark grants `status: "revoked"` with `revokedAt` if the EOA is no longer delegated to WalletChan's default DeleGator, `disabledDelegations(hash)` is already true, or a stored `NonceEnforcer` term no longer matches current onchain nonce; if RPC status cannot be verified, active reads fail closed instead of returning the grant. Successful onchain DelegationManager disable receipts also mark the grant revoked. `wallet_getGrantedExecutionPermissions` returns only non-expired active grants scoped to the requesting origin, active account, and chain. Additive; absence means no grants. | next |
| `pendingWatchAssetRequests` | `PendingWatchAssetRequest[]` — `{ id, asset, chainId, origin, favicon, timestamp }` | Pending `wallet_watchAsset` prompts. `asset` is `{ address, symbol, decimals, image? }`. No age-based expiry; survives popup close until accepted/rejected or explicit authorization invalidation. Result is written to `watchAssetResult:{id}`. | next |
| `pendingAddChainRequests`  | `PendingAddChainRequest[]` — `{ id, chainId, chainName?, nativeCurrency?, rpcUrls?, blockExplorerUrls?, origin, favicon, timestamp }` | Pending `wallet_addEthereumChain` prompts. No age-based expiry; survives popup close until accepted/rejected or explicit authorization invalidation. Result is written to `addChainResult:{id}`. | next |
| `dappPermissions` | `Record<canonicalOrigin, { origin, hostname, title?, favicon?, approvedAt, lastConnectedAt }>` | Persistent injected-provider account visibility grants. Exact trusted `http(s)` origin is derived from the Chrome message sender; title/favicon are bounded display-only metadata. A grant applies to whichever WalletChan account the site currently receives, so account switches do not require another connection prompt. Absence means the site receives `[]` from `eth_accounts`. | next |
| `pendingDappConnectionRequests` | `PendingDappConnectionRequest[]` — `{ id, origin, hostname, title?, favicon?, tabId?, frameId?, timestamp }` | Durable queue for unapproved top-level `eth_requestAccounts` calls. No age-based expiry. The content script waits on `dappConnectionResult:{id}` so the request survives MV3 service-worker restarts and popup lifecycle changes. | next |
| `walletConnectPendingRequests` | `Record<internalId, { id, kind, topic, requestId, method, timestamp, terminalResponse? }>` | Durable WalletConnect request claims, deferred routes, and response outbox. `kind` is `"claim"`, `"transaction"`, `"signature"`, `"erc7715Permission"`, or `"batch"`; Safe `wallet_sendCalls` uses `batch` so the bundle ID is returned only after the first explicit owner authorization. `terminalResponse` is the first committed JSON-RPC result/error plus timestamp. `(topic, requestId)` is claimed atomically before work starts, so a relay replay cannot enqueue or sign twice. Pre-prompt claims expire after 2 minutes; unresolved prompt routes do not age-expire; already-terminal response routes are pruned after 30 minutes if delivery/session cleanup did not remove them first. A terminal route is normally removed only after relay delivery succeeds or WalletKit confirms the session ended. Additive; older route-only records remain readable and absence means no in-flight WC requests. | next |
| `walletConnectChainId` | `number` | WalletConnect-specific active EVM chain ID. Updated by the WalletConnect screen's chain selector, explicit WC `wallet_switchEthereumChain` requests, and inferred `args.params.chainId` changes from WC requests. Separate from `chrome.storage.sync.chainName` so injected dapps keep their existing per-tab chain behavior. Absence falls back to the shared saved `chainName` context or the first visible chain for the active account type. | next |
| `walletConnectStorageNamespace` | `"wallet-reset-<uuid>"` | WalletConnect SDK storage identity selected after a wallet reset. Absence deliberately keeps an existing install on the legacy unprefixed SDK store. Reset tears down/purges the old SDK state and writes a fresh namespace **before** wallet data is cleared, so a replacement wallet cannot inherit old sessions or pairings. A present malformed value fails closed instead of falling back to the legacy identity. This key is rotated, not removed, by reset. | next |
| `sponsoredTransferIntents` | `SponsoredTransferIntentRecord[]` (max 20) — `{ version: 1, id, txId, accountId, accountAddress, accountType, to, value, amount, createdAt, validBefore, state: prepared \| submitting \| ambiguous \| submitted \| consumed, encryptedPayload, attempts, lastError?, txHash? }` | Recovery records for Base USDC ERC-3009 sponsored transfers. `encryptedPayload` contains the exact signed authorization (including nonce/signature) encrypted with the general vault key; the remaining fields are bounded routing/display metadata. Ambiguous records are not re-submitted or pruned by local wall time: two fixed Base RPCs must agree on the nonce state at exact finalized blocks. Submitted/consumed records remain semantic dedupe markers until the trusted UI acknowledges the stored intent ID. Malformed storage fails closed, and account removal/reset is blocked while any record remains. Absence means no transfer is awaiting recovery or acknowledgment. | next |
| `crossDappBatch`           | `CrossDappBatch \| null` — `{ fromAddress, chainId, chainName, accountType, entries: [{ txId, tx, origin, favicon, addedAt, source?, accountType?, bankrCredentialTag?, transport provenance... }], createdAt }` | Single user-assembled cross-dapp batch. Locked to the first entry's pinned account/from/chain. Entries copy transport provenance and Bankr credential-generation binding before source pending rows are removed; legacy Bankr entries missing the tag fail closed. ERC-5792 siblings remain grouped for terminal status fan-out. | v2.4.0; bindings next |
| `bundleStatuses`           | `BundleStatus[]` — `{ id, chainId, status, atomic, txHash?, txHashes?, receipts?, createdAt, completedAt?, error?, origin?, walletConnect?, splitMode?, splitCalls?, splitNextIndex?, splitContext? }` | ERC-5792 `wallet_getCallsStatus` lifecycle state. Retained up to 100 entries and pruned after 24h. WalletConnect-created bundles pin `{ topic, requestId, method }`; split-mode fields track manually split non-atomic batches and the pinned context used to enqueue each single-tx confirmation. | next |
| `txHistory` | Legacy `CompletedTransaction[]` | Read only as the idempotent migration source for IndexedDB `walletchan-history`. Every valid entry is compacted before import; additive token-funded ERC-4337 fields, replacement/broadcast recovery metadata, OP Stack/Arbitrum force-inclusion data, and bounded public Privacy Pools projections (`privacyShieldMeta`, `privacyRagequitMeta`, `privacyUnshieldMeta`) are retained. Privacy markers contain no commitment, label, derivation index, note, proof, calldata, or recovery material. The key is removed only after all imports commit and is not written by current code. | v1.0.0; migrated next |
| `pendingBridges`           | `Record<sourceTxHash, PendingBridge>` — `{ txId, sourceTxHash, sourceChainId, destinationChainId, destinationChainName, receiverAddress, createdAt, requestHash?, bungeeStatusCode?, lastPolledAt?, routeName? }` | Cross-chain bridge requests waiting on destination-chain settlement. Written by `maybeStartBridgePolling` after the source tx confirms; `requestHash` is the Socket quoteId when available. Entries are removed once `bridge/statusApplication.ts` sees a terminal mapped status code (`FULFILLED` / `SETTLED` / `EXPIRED` / `CANCELLED` / `REFUNDED`). Resumed on `runtime.onStartup` so a long-running bridge eventually fires its notification even if the service worker dies mid-poll. Auto-pruned at startup if older than 1h with no terminal state. | next     |

ERC-7715 onchain revoke txs add optional `erc7715PermissionRevokeMeta` to
`pendingTxRequests` and `txHistory`. Shape:
`{ grantId, origin?, favicon?, permissionType?, delegate?, tokenAddress?,
amount?, periodDuration?, expiresAt?, approvalRevocationMethods? }`. `grantId` is the receipt-poller key
used to mark the grant locally revoked only after
`disableDelegation(delegation)` succeeds; the other fields are public display
snapshots so the transaction confirmation can render the revoke in human terms
without re-reading the reusable signed delegation context.

### Chat & Portfolio

| Key                  | Shape                                                              | Description                                                                  | Introduced |
| -------------------- | ------------------------------------------------------------------ | ---------------------------------------------------------------------------- | ---------- |
| `chatHistory`        | `Conversation[]` — `{ id, title, messages, createdAt, updatedAt }` | Chat conversations with Bankr AI. Max 50 conversations, 100 messages each.   | v0.2.0     |
| `portfolioSnapshotsV2` | `Record<address, HoldingsSnapshot[]>`                              | Signed net portfolio value snapshots per address; existing historical snapshots are preserved and are not retroactively corrected. 1-hour min interval, 8-day retention. Replaces and purge-removes aggregate-only `portfolioSnapshots` records that may contain Tempo's native-balance sentinel. | next     |
| `portfolioHoldingsCache` | `{ version: 4, entries: Record<"address|visible-chain-key", HoldingsSnapshot> }` | Best-effort debt-aware display cache. Optional `borrowAssets` holds positive debt magnitudes; net position and aggregate values may be negative. V1-V3 caches are rejected on read and idempotently removed by the existing startup/periodic `storage/cachePruner.ts` path because historical gross positions cannot be repaired. Current stores retain at most four entries / 4 MiB, 1,000 tokens and 100 positions per entry, 50 assets per supply/reward/debt collection, and a 24-hour TTL. Absence refetches live data. DOM-localStorage mirrors remain purge-only. | next |
| `hiddenPortfolioTokens` | `HiddenPortfolioToken[]` — `HiddenPortfolioToken` is `{ chainId, contractAddress, symbol?, name?, logoUrl?, hiddenAt }` | Global list of ERC-20 tokens hidden from Holdings across all wallet addresses. `loadPortfolioTokenCatalog` filters these before totals are calculated, so current value and newly-written snapshots exclude hidden tokens. Add Token / wallet_watchAsset remove the matching hidden entry globally. Additive; absence means no hidden tokens. Older per-address development records are flattened lazily. | next |
| `ensIdentityCache`   | `Record<chainId:lowercaseAddress, { name, avatar, resolvedAt, needsAvatar?, reverseVersion? }>`       | Resolved ENS/Basename/WNS/GNS/Mega names and avatars. 6-hour cache. `needsAvatar` marks a forward-resolved contact-name hint whose reverse lookup can be skipped; it must still be forward-verified before display and per-account avatar enrichment. Existing complete entries remain readable; the worker queue adds no persisted fields or migration. | v1.0.0     |
| `ensAvatarImageCache` | `Record<url, { dataUrl, sizeBytes, cachedAt, lastAccessedAt }>`   | Avatar/token-logo image bytes re-encoded to WebP (via `createImageBitmap` + `OffscreenCanvas`, background-only) and stored as data URLs by `avatar/repository.ts` behind the stable `avatarImageCache.ts` facade. The exact key/schema remains unchanged. Locked best-effort writes are keyed by source URL, use a 14-day TTL, and LRU-prune to 200 entries / 5 MB; `storage/cachePruner.ts` also compacts periodically. Re-encoding strips SVG scripts/metadata so cached bytes are guaranteed raster pixels. This reset-aware key is the sole renderer source; older `walletchan:imageCacheMirror:v1` DOM-localStorage mirrors are purged and never read. Persisted entries are revalidated before reuse, and wallet reset/fresh onboarding abort and epoch-invalidate old work; a cache write that crosses the reset epoch removes its stale entry. | v3.3.0 |
| `customTokens`       | `CustomToken[]` — `{ contractAddress, chainId, symbol, name, decimals, image?, addedAt }` | User-added and `wallet_watchAsset` ERC-20 tokens for portfolio tracking. Addresses are lowercase and identity is chain-plus-address; optional `image` is the dapp-provided logo. The exact array is owned by `tokens/customTokenStorage.ts` under the `local:customTokens` mutation lock; root `customTokenStorage.ts` is a compatibility facade. Merged into holdings on each load and skipped if the API already returns the token. | v2.2.0 |
| `customDelegates`    | `Record<accountId, Record<chainId, "0x...">>` | Per-account × per-chain EIP-7702 custom-delegate mirror owned by `delegation/storage.ts` (stable `delegationStorage.ts` facade). Addresses are stored lowercase and every exact-shape read-modify-write is serialized by `local:customDelegates`. Runtime batch resolution trusts `eth_getCode(EOA)` and the default-delegate registry, not this storage key. Reconciled from chain after Set/Revoke receipts, cleared automatically on account removal and when the onchain delegate is revoked/default. See [`7702.md`](./7702.md). | next |
| `networkRpcUrls` | `Record<decimalChainId, Array<{ url: string, name?: string }>>` | Optional Settings-only RPC history owned by `network/rpcHistoryRepository.ts`. Each chain retains at most 10 URL-deduplicated HTTP(S) endpoints with optional 64-character display names; the active URL is kept first but remains authoritative only in `chrome.storage.sync.networksInfo[*].rpcUrl`. At most 100 chain records are accepted. Service-worker writes apply the same URL/security validation as active RPC configuration. Released `string[]` records decode without migration and are rewritten as endpoint objects only after a successful edit. Missing history falls back to the active URL. Wallet reset removes this wallet-scoped preference. | next |
| `recentlyReceivedTokens` | `Record<"chainId-address", { chainId, contractAddress, addedAt, symbol?, decimals?, logoUrl?, name? }>` | Tokens the user just received in a confirmed tx but the upstream portfolio API hasn't re-indexed yet. Best-effort write by `assetChangesExtractor` after a tx's ERC-20 Transfer logs decode an inbound entry and before broadcasting the tx-history asset-change update; merged into the portfolio catalog (`loadPortfolioTokenCatalog`) like `customTokens` until the entry expires. Auto-expires per-entry after 5 min — lazy pruning inside `getRecentReceivedTokens`. | next |
| `coingeckoMarketCache` | `Record<coinId, { priceUsd, logoUrl?, fetchedAt }>`             | Shared CoinGecko market cache for native asset price + image lookups. Used by gas estimation and custom-chain native token resolution. | v2.3.0 |
| `coingeckoSearchCache` | `Record<query, { coins, fetchedAt }>`                            | Cached CoinGecko search responses for resolving unknown custom native assets to a coin ID. | v2.3.0 |
| `coingeckoNativeResolutionCache` | `Record<lookupKey, { coinId, fetchedAt }>`             | Maps custom native asset descriptors (`chainName/native name/symbol`) to a resolved CoinGecko coin ID to avoid repeated searches. | v2.3.0 |
| `coingeckoErc20PriceCache` | `Record<"chainId-address", { priceUsd, fetchedAt }>`         | Cached ERC-20 USD prices for custom tokens (CoinGecko `simple/token_price` first, GeckoTerminal fallback). Populates portfolio prices that the upstream portfolio API didn't return. 5-min TTL. | next     |
| `tokenInfo:{chainId}:{address}` | `{ data: { name, symbol, decimals }, fetchedAt }`        | Cached onchain ERC-20 metadata. Avoids 3-RPC roundtrip (`name` + `symbol` + `decimals`) every time we render a token amount. Symbol/decimals are immutable on chain; 30-day TTL is a safety net for occasional proxy-upgrade `name` changes. Written by `fetchTokenInfo` in `swap/tokenInfo.ts`; root `swapApi.ts` is a compatibility facade. | next |
| `tokenLogo:{chainId}:{address}` | `{ logoUrl: string, fetchedAt, fallbackVersion? }`                          | Cached per-token logo URL resolved from the swap token list, then the WalletChan API's verified MetaMask token-icon fallback. Empty string = known-no-logo. Replaces the per-render token-list payload for inline logos, so only the small URL crosses the popup ↔ background channel. Positive results use a 30-day TTL; versioned misses use a six-hour TTL so newly available upstream logos recover sooner. Pre-MetaMask empty records have no `fallbackVersion` and are retried immediately. Written by `getCachedTokenLogo` in `swap/tokenLogo.ts`. The actual image bytes are cached separately in `ensAvatarImageCache` (shared with ENS avatars). | next |
| `ethShLabels:{chainId}:{address}` | `{ labels: string[], fetchedAt }`                       | Cached eth.sh contract labels (e.g. `["Permit2"]`, `["Uniswap V3 Router"]`). Empty array = known-no-labels (still cached to avoid re-hitting on every popup mount). Shared by six surfaces (tx + approve + signature + clear-signing + AddressParam + batch inline summary) via `getEthShLabels` in `lib/ethShLabelsCache.ts`, which also dedupes in-flight requests so a 5-call batch to the same spender makes one fetch instead of six. 7-day TTL. | next |
| `swapTokenList:{chainId}` | `{ tokens: SwapToken[], fetchedAt }`                              | Cached swap token list response for a chain. Pinning/extra token merge happens on read, so the cached upstream payload can stay raw. 1-day TTL. Written by `getCachedTokenList` in `swap/tokenList.ts`; root `swapApi.ts` is a compatibility facade. | next |
| `bungeeChains` | `{ chains: BungeeChain[], fetchedAt }` | Cached Bungee supported-chain list for bridge chain pickers and chain-logo fallbacks. 24-hour TTL. Written by `getCachedBungeeChains` in `bridge/catalogCache.ts` through the stable `bridgeApi.ts` facade; mirrored in memory by `lib/bungeeChainCache.ts`. | next |
| `bungeeTokens:{chainId}` | `{ tokens: BungeeToken[], fetchedAt }` | Cached Bungee token list for one chain. 24-hour TTL. Written by `getCachedBungeeTokens` in `bridge/catalogCache.ts` through the stable `bridgeApi.ts` facade; WCHAN is pinned on Base at read time, not stored as a migration requirement. | next |

### Local Settings

| Key               | Shape                       | Description                                                                                                      | Introduced |
| ----------------- | --------------------------- | ---------------------------------------------------------------------------------------------------------------- | ---------- |
| `selectedThemeId` | `"bauhaus" \| "midnight"`   | Active theme ID. Absent or invalid value falls back to `"bauhaus"` to preserve existing installs. Fresh installs initialize this key to `"midnight"` through `background/lifecycle/installUpdate.ts`; renderer theme selection writes the same canonical local key. Mirrored to `window.localStorage` for synchronous pre-React boot (no flash). See `_docs/THEMING_PRD.md`. | v3.2.0 |
| `soundsEnabled` | `boolean` | Global interaction-sound preference used by every extension renderer. Absent or invalid values default to `true`; Settings → Sounds writes the canonical local value and open views update through `chrome.storage.onChanged`. Additive and non-critical, so no migration is required. | next |
| `historyNftMetadataCache` | `Record<chain:contract:tokenId:block, { name?, collectionName?, symbol?, image?, historical, cachedAt, lastAccessedAt, sizeBytes }>` | Best-effort 24-hour NFT display cache capped at 500 entries and 10 MiB. Raw token URI is never stored. Inline image data remains memory-only; only image URLs accepted by the shared remote-image policy persist. Reset clears it. | next |

These metadata/image cache keys are non-critical. Cache writes are best-effort
and may be skipped if `chrome.storage.local` rejects the write; callers still use
the live response. `storage/cachePruner.ts` deletes expired `tokenInfo:*`,
`tokenLogo:*`, `ethShLabels:*`, `swapTokenList:*`, `cs:desc:*`, CoinGecko cache
entries, stale `portfolioHoldingsCache` entries, and old avatar image entries
so cache bloat does not block wallet state writes. Bridge/Bungee caches use
read-time 24-hour TTLs and are overwritten on the next successful fetch.

### Transient (dynamic keys)

| Key Pattern         | Shape                                                   | Description                                                                                                            |
| ------------------- | ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `notification-{id}` | `string` (explorer URL) or `{ type, txId }`             | Notification click metadata. Created on tx completion, removed on click/dismiss.                                       |
| `txResult:{txId}`   | `{ result: { success, txHash?, error? }, timestamp }`   | Transaction result. Written by background on confirm/reject, read+deleted by content script. A matching WalletConnect route first commits the terminal JSON-RPC result/error to `walletConnectPendingRequests`, then attempts relay delivery; relay failure retains that outbox entry for safe replay without another broadcast. Stale keys cleaned >30m. |
| `sigResult:{sigId}` | `{ result: { success, signature?, error? }, timestamp }` | Signature result. Written by background on confirm/reject, read+deleted by content script. A matching WalletConnect route uses the same persist-before-delivery outbox rule so a relay retry cannot trigger another signature. Stale keys cleaned >30m. |
| `rpcResult:{id}`    | `{ result: { result?, error? }, timestamp }`             | RPC proxy result. Written by background after RPC call, read+deleted by content script. 30s timeout, stale keys cleaned >30m. |
| `addChainResult:{id}` | `{ result: { success, error?, rpcUrl?, chainName?, shouldSwitch? }, timestamp }` | `wallet_addEthereumChain` result. Written by background after accept/reject, read+deleted by content script. Stale keys cleaned >30m. |
| `watchAssetResult:{id}` | `{ result: { success, error? }, timestamp }` | `wallet_watchAsset` result. Written by background after accept/reject, read+deleted by content script. Stale keys cleaned >30m. |
| `erc7715PermissionResult:{id}` | `{ result: { success, result?, error? }, timestamp }` | ERC-7715 permission approval result. Written by background after grant/reject/timeout. Injected requests read+delete it from the content script; WalletConnect requests commit it to the terminal response outbox before relay delivery. Stale keys are reset with wallet state. |
| `dappConnectionResult:{id}` | `{ result: { success, accounts?, error?, code? }, timestamp }` | Result bridge for injected `eth_requestAccounts`. Approval returns the current account for the requesting tab; rejection uses EIP-1193 code `4001`. The content script consumes and removes the result. |
| `batchTxAck:{bundleId}` | `{ result: { success, id?, error?, code? }, timestamp }` | Initial ERC-5792 `wallet_sendCalls` acknowledgement. Lets the dapp receive a bundle ID before final execution. Read+deleted by content script / WalletConnect adapter. Stale keys cleaned >30m. |
| `batchTxResult:{bundleId}` | `{ result: { success, id?, txHash?, txHashes?, error?, code? }, timestamp }` | ERC-5792 batch terminal/offchain result for content-script or WalletConnect callers. Read+deleted by the waiting caller. Stale keys cleaned >30m. |
| `capabilitiesResult:{id}` | `{ result: unknown, timestamp }` | `wallet_getCapabilities` result. Written by background, read+deleted by content script. Stale keys cleaned >30m. |
| `callsStatusResult:{id}` | `{ result: unknown, timestamp }` | `wallet_getCallsStatus` result. Written by background, read+deleted by content script. Stale keys cleaned >30m. |
| `fiProgress:{txId}` | `ForceInclusionState` | Force-inclusion progress state for a transaction. Stored while replacement/force-inclusion work is in flight, updated by background workers, and removed by wallet reset. |

### Clear Signing (ERC-7730)

| Key Pattern                              | Shape                                                  | Description                                                                                                          |
| ---------------------------------------- | ------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------- |
| `cs:enabled`                             | `boolean`                                              | Master toggle owned by `clearSigning/settings.ts`. Absent or `true` = enabled; `false` = opt-out, no descriptor cache/network work and a purge of `cs:desc:*`. |
| `cs:desc:{chainId}:{address}:{kind}:{selector\|format}` | `{ schemaVersion?: number; updatedAt: number; descriptor: Descriptor \| null }` | Per-format cache owned by `clearSigning/descriptorCache.ts`. Hits TTL 7d, misses TTL 1d. `kind` is `"calldata"` or `"eip712"`; the final segment is the calldata selector or a length + hash of the EIP-712 encoded type. `schemaVersion` (current: 3) invalidates older entries. Proxy resolution clones the implementation descriptor and appends the proxy to `context.contract.deployments` or `context.eip712.deployments` before caching, so deployment verification keeps working. See `_docs/CLEAR_SIGNING.md`. |

### ENS Browsing (`.eth` address-bar resolution)

| Key                | Shape                                                                                                                            | Description                                                                                                                                                                                                                                                                                              | Introduced |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| `ensBrowsing`      | `{ enabled?: boolean; useLocalGateway?: boolean; pinOnchainHtml?: boolean; gatewayHost?: string; gatewayPort?: number }`           | ENS browsing toggle bundle. Absent OR `enabled` undefined → hosted-gateway routing (eth.limo / w3eth.io) is ON. `useLocalGateway` (route IPFS/IPNS through local Kubo subdomain gateway) and `pinOnchainHtml` (pin ERC-4804 bodies to Kubo) default OFF. `gatewayHost`/`gatewayPort` default `localhost`/`8080`. Legacy keys `tier1`/`tier2aLocalIpfs`/`tier2bKubo` are read on first load and projected onto the new shape. | next       |
| `ensResolveCache`  | `Record<lowerEnsNameOrAddress, { ensName: string; kind: "ipfs" \| "ipns" \| "web3"; value: string; resolvedAt: number; contractAddress?: \`0x${string}\`; title?: string; favicon?: string }>` | ENS/address-keyed resolution cache. 1-hour TTL, 500-entry LRU on insert. Written by the SW resolver after a successful resolution, including raw `0x` ERC-4804 address-mode resolutions; read on the interstitial cache-check fast-path so repeat visits redirect synchronously and by `browse.html` to show cached dapp tiles. Optional title/favicon metadata is attached by gateway content scripts after page load.                                                                                       | next       |
| `ensBookmarks`     | `Record<lowerEnsNameOrAddressAndPath, { ensName: string; path: string; kind?: "ipfs" \| "ipns" \| "web3"; contractAddress?: \`0x${string}\`; title?: string; favicon?: string; addedAt: number }>` | User-pinned dapp3 favorites shown above recently cached dapps in `browse.html`. Written by the injected ENS banner star button and keyed by identity + path so different in-dapp pages can be pinned separately. Bookmark metadata is non-secret and comes from the current page title/favicon.                                                                                                      | next       |
| `ensWeb3UrlCache`  | `Record<lowerContractAddress, { contractAddress: string; contentHash: string; cid: string; bodyLen: number; lastAccess: number; ensName?: string }>` | Per-contract sha256 fingerprint + Kubo CID cache for ERC-4804 onchain HTML. Only written when Tier 2b is ON. LRU-evicted to a configurable budget (default 50 MB / 200 entries). Entries also have a mirrored MFS pin at `/dapp3/web3/{address}/{contentHash}` in Kubo for direct enumeration.            | next       |

---

## IndexedDB

Database `walletchan-reputation-v1` version 1 is a disposable public dataset cache
(introduced next). Its `snapshots` store holds only `phishing` and `directory`
records: `{ snapshot, etag, checkedAt, attemptedAt }`. Snapshot schema 1 contains
source `fetchedAt`, a content revision and public lists. It never stores checked
hostnames, wallet identifiers, verdict histories, or credentials. All reads are
validated. Missing/corrupt/blocked/quota-failed storage falls back to packaged
snapshots; no old database/key is rewritten and no migration is required.
Successful checks occur every 5 minutes / 12 hours; failures retry after 5 minutes.
This public non-wallet cache survives wallet reset and can be safely rebuilt.


Database `walletchan-history` version 4 is the authoritative transaction-history store.

| Store | Shape | Retention |
| --- | --- | --- |
| `transactions` | Compact `CompletedTransaction` plus lowercase `ownerAddress` and byte accounting. Settled `tx.data` is removed; `calldataSelector` may remain. Asset arrays are headers only. | Up to 1,000 settled rows per account/network and 50 MiB total; processing/pending recovery rows are exempt. |
| `signatures` | Public ID/account-reference/owner/time/byte indexes plus AES-GCM encrypted signature content referencing shared account metadata. No returned signature bytes. | 10,000 rows / 25 MiB; oldest first; 2 MiB plaintext per row, with a history-only bounded decoder; shared secret bounds are unchanged. |
| `signatureAccounts` | Account ID key plus encrypted `{id,address,type}` metadata and byte accounting, stored once per signing account. | Counted once in the 25 MiB signature budget; deleted atomically when no signature references it. |
| `signatureState` | Recording start timestamp and cumulative retention prune count. | Explicit clear preserves state; wallet reset clears it. |
| `assetTransfers` | One ERC-20 or NFT transfer per row keyed by transaction/leg/index. NFT rows contain only contract, token ID, standard, amount, direction, and counterparty. | Removed atomically with the owning transaction. |

Activity uses the owner/chain/created indexes in 30-row cursor pages. Full
calldata and NFT display metadata are fetched on demand from configured RPCs.
Manual reset, onboarding rollback/residue cleanup, and account removal clear
the corresponding IndexedDB state in addition to `chrome.storage` keys.

## chrome.storage.sync

Syncs across Chrome profiles (if signed in). Persists across restarts.

### Core State

| Key               | Shape                                           | Description                                                                                     | Introduced |
| ----------------- | ----------------------------------------------- | ----------------------------------------------------------------------------------------------- | ---------- |
| `address`         | `string` (`0x...`)                              | Legacy compatibility and new-tab default mirror. Provider/account authorization uses the sender-bound `tabAccounts` entry instead. | v0.1.0     |
| `displayAddress`  | `string`                                        | Display-friendly compatibility/default mirror for `address`; not authoritative for established tabs. | v0.1.0     |
| `chainName`       | `string` (e.g. `"Base"`)                        | Shared saved chain context used to initialize already-connected injected providers (unconnected pages use mainnet) and as a fallback by other flows; not a wallet-wide selected network. Live injected chain state is per tab/document.                    | v0.1.0     |
| `networksInfo`    | `Record<string, { chainId, rpcUrl, hidden?, isCustom?, explorer?, nativeCurrency? }>` | Supported network runtime config. `rpcUrl` is the sole active endpoint read by runtime consumers. The onboarding welcome screen can configure the Ethereum entry through the same repository before adding accounts; fresh initialization preserves it without new keys or migration. Built-ins are normalized from `chainRegistry`; this key also stores hidden flags and user-added custom chains. `network/networkRepository.ts` owns the exact storage shape and `network/networkMutations.ts` owns service-worker writes; `NetworksContext` mirrors storage changes and bootstraps missing defaults through `ensureNetworksInfo`. Exact saved copies of the retired Ethereum Sepolia default `https://sepolia.drpc.org`, Base default `https://base.drpc.org`, or Tempo default `https://rpc.presto.tempo.xyz` (including its trailing-slash form) resolve to the current registry RPC; `ensureNetworksInfo` persists that normalization idempotently. Distinct custom RPCs, hidden flags, and saved history remain intact. | v0.1.0 |
| `activeAccountId` | `string` (UUID)                                 | Shared fallback for tabs without a connected dapp and compatibility paths without tab context. Activating or selecting an account in a connected dapp tab updates it to that scoped account without changing other dapp-tab overrides. | v1.0.0     |
| `tabAccounts`     | `Record<number, string>` (tabId → accountId)    | Legacy read-only migration source. Current tab selections live in local storage; no current writer may grow this sync item. Retained for one release cycle and cleared by explicit tab clear, onboarding cleanup or wallet reset. | v1.0.0     |

### Settings

| Key                  | Shape         | Description                                                                                             | Introduced |
| -------------------- | ------------- | ------------------------------------------------------------------------------------------------------- | ---------- |
| `autoLockTimeout`    | `number` (ms)               | Auto-lock timeout owned by `session/autoLockPolicy.ts` and applied by `session/timeoutTransitions.ts`. Values: 0, 60000, 300000, 900000, 1800000, 3600000, 14400000. Missing or invalid values resolve/migrate to the finite 15-minute default (`900000`); `0` is preserved only as an explicit Never choice. | v1.0.0; default hardened next |
| `explorerEnhancementsEnabled` | `boolean` | Block explorer transaction-details preference. On by default; only exact `false` disables injection and removes mounted explorer views. Contains no account or signing data. | v4.1.0 |
| `sidePanelMode`      | `boolean`                   | Active popup-versus-sidepanel preference owned by `windowing/`; missing reads as enabled only when support is available, while startup activates the panel only after an explicit `true`. | v0.2.0     |
| `sidePanelVerified`  | `boolean`                   | Released legacy field retained in reset/migration manifests for compatibility. Runtime windowing no longer reads or writes it; do not reinterpret or delete it without a separate migration review. | v0.2.0     |
| `isArcBrowser`       | `boolean`                   | Stored UI-detected Arc flag read by `windowing/`; disables sidepanel without deleting the user's mode preference. | v0.2.0     |
| `hidePortfolioValue` | `boolean`                   | User preference to hide USD values in portfolio.                                                        | v1.0.0     |
| `unifyPortfolioBalances` | `boolean`               | Default-on preference controlling whether canonical ETH, USDC, and USDT balances are grouped across networks in Holdings. Missing or malformed values resolve to `true`. | next |
| `followDappNetwork` | `boolean`               | Default-on preference controlling whether Assets and Activity follow the active connected dapp's network. Disabling shows all networks until the user chooses a filter manually; missing or malformed values resolve to `true`. | next |
| `walletHomeModeV1`   | `"public" \| "private"`   | Local unlocked-home presentation mode. Missing or malformed values fail to `public`; this setting changes no active account, dapp permission, provider routing, signing authority, or privacy capability. Reset removes it. | next |
| `defaultGasTier`     | `"slow" \| "standard" \| "fast"` | User's last preset gas-tier choice from the tx-confirmation tier picker. Absent = default `"standard"`. The Custom tier is intentionally not persisted — it's always a one-shot opt-in for the current confirmation. | v3.4.0 |
| `swapSlippageBps`    | `number` (BPS, 1–10000) | User's last slippage tolerance in basis points (e.g. `100` = 1%). Absent = `DEFAULT_SLIPPAGE_BPS` (1%). Read once on SwapView mount; persisted on every SlippageSettings change so a user-selected tolerance is preserved across sessions. | next |

---

## chrome.storage.session

Native storage is memory-backed, cleared when the browser closes, and never
synced. Supported Chrome and Firefox builds use the native API. The
compatibility fallback for browsers/forks without it uses prefixed local keys
only for non-secret session metadata/context and clears them on startup;
password restoration is disabled without the native API.

Native `storage.session` uses the browser's default `TRUSTED_CONTEXTS` access:
the service worker and privileged extension-origin pages may read it, while
content scripts cannot by default. `setAccessLevel("TRUSTED_CONTEXTS")` does not
make the area worker-only. A content-script compromise can read the random
`sessionEncKey` local half but not the session ciphertext; a privileged
extension-page compromise can read both halves and is therefore inside the
secret-bearing trust boundary. Either half alone is insufficient to restore a
session, and a copied profile after browser close lacks the session half.

| Key                        | Shape                        | Description                                                                                                                          | Introduced |
| -------------------------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ---------- |
| `sessionId`                | `string` (UUID)              | Session identifier for tracking across service worker restarts.                                                                      | v1.0.0     |
| `sessionStartedAt`         | `number` (timestamp)         | When the session was established.                                                                                                    | v1.0.0     |
| `autoLockNever`            | `boolean`                    | Flag indicating this session uses "Never" auto-lock.                                                                                 | v1.0.0     |
| `encryptedSessionPassword` | `{ data, iv }` (base64)      | Password ciphertext and IV for session restoration after service worker restart. The AES key half lives in `chrome.storage.local.sessionEncKey`. Only set when auto-lock is "Never" **and native `chrome.storage.session` exists**. The non-native fallback never persists this secret; updated workers remove fallback artifacts left by older builds, including after a browser upgrade gains native session storage, without deleting a valid current native session. | v1.0.0     |
| `encryptedSessionVaultKey` | `{ version: 1, data, iv, passkeyBinding }` (base64 fields) | AES-GCM ciphertext for exactly one 32-byte general vault capability after passkey unlock. `passkeyBinding` is an exact 32-byte SHA-256 fingerprint of stable validated passkey-record fields; it and `{ sessionId, master }` are authenticated as AAD. It never contains a password, PRF output, API key, private key, mnemonic key, or seed phrase. Only set for explicit Never with native session storage. | next |
| `sessionCredentialKind`    | `"password" \| "passkey-vault"` | Exact discriminator for the one allowed credential envelope. Missing, unknown, ambiguous, or type-inconsistent records fail closed. | next |
| `passwordType`             | `"master" \| "agent"`        | Which password was used to unlock. Restored to maintain agent password access control guards after service worker restart.           | v1.3.0     |
| `tab:{tabId}`              | `TabContext` — `{ ensName, kind, value, path, search, hash, contractAddress?, resolvedAt }` | Per-tab ENS resolution context. Written by the SW after a successful `.eth` redirect, read by the banner content script via `chrome.runtime.sendMessage({ type: "get-tab-ctx" })` so it can render the original ENS identity on top of the gateway-served page. Cleaned up on `chrome.tabs.onRemoved`. | next       |

---

## IndexedDB

### Privacy Pools profile-isolated databases (version 1)

This additive, extension-origin database is owned only by
`chrome/privacy/operations/repository.ts`. Development preserves the released
Sepolia name `walletchan-privacy-v1`; production uses
`walletchan-privacy-mainnet-v1`. Missing on an older install means no
prepared Privacy Pools operation; no eager migration is required.

| Store | Key / indexes | Shape and policy |
| --- | --- | --- |
| `operations` | Key path `summary.id`; unique `summary.requestId`; non-unique `summary.dedupeKey`; `summary.createdAt` | At most 100 exact V1 Shield records. The sanitized summary contains the public active-chain account, amount, fee, route, state, and timestamps. `encryptedDetails` contains the deposit index, precommitment, and calldata under the dedicated privacy key with a fresh 12-byte AES-GCM IV; AAD binds the key ID and complete public summary. The newest 20 summaries may be returned to Activity. |
| `metadata` | Key path `key`; singleton `nextDepositIndex` | Exact non-negative integer counter. It and the matching operation record advance atomically in one read-write transaction. Durable indices are `0..0xfffffffe`; the final uint32 index is reserved for non-persisted review material. |

The database is wallet-scoped even though it is not part of
`chrome.storage.local`. `background/resetRouter.ts` explicitly deletes it under
the wallet-secret/reset barriers, and fresh-onboarding disposable-residue or
marked rollback cleanup deletes it before a replacement wallet can begin. The
encrypted operation data is recoverable/disposable from a custody perspective:
losing a prepared-but-unsubmitted record loses no funds, while submitted state
must eventually rebuild from the privacy phrase and verified onchain history.

### Privacy Pools supporting IndexedDB databases

| Database | Contents and policy |
| --- | --- |
| `walletchan-privacy-commitments-v1` / `walletchan-privacy-commitments-mainnet-v1` | At most 1,024 encrypted current commitment records. A confirmed deposit is materialized after its exact pool event is indexed, before ASP approval, so the original depositor retains an immediate public exit. Revision-bound AAD protects deposit/withdrawal indexes, current balance, commitment/nullifier lineage, original depositor, and ASP/recovery status. Renderer access is aggregate-only. |
| `walletchan-privacy-withdrawals-v1` / `walletchan-privacy-withdrawals-mainnet-v1` | At most 256 encrypted, request-idempotent Unshield records. Public tracking is restart-safe; commitment linkage, signed relayer quote, expected nullifier, and replacement commitment stay encrypted. |
| `walletchan-privacy-ragequits-v1` / `walletchan-privacy-ragequits-mainnet-v1` | At most 256 encrypted public-recovery records. Commitment linkage, nullifier, proof calldata, and prior status (including `awaiting_asp`) stay encrypted. Rejection or pre-submit failure restores that prior status. A user-rejected record may remain as safe cleanup/dedupe history but is filtered from the bounded Activity projection; genuine failures remain visible. |
| `walletchan-privacy-portfolio-v1` / `walletchan-privacy-portfolio-mainnet-v1` | At most 193 encrypted private balance/ETH-price/USD points with eight-day retention and no more than hourly time samples unless the confirmed balance changes. Fresh-IV AES-GCM under the dedicated privacy key binds each payload to its public record/key/timestamp header; reset and recovery replacement delete the database. |
| `walletchan-privacy-events-v1` / `walletchan-privacy-events-mainnet-v1` (DB version 2) | Disposable public active-pool `Deposited`, `Withdrawn`, and `Ragequit` logs plus an active-profile checkpoint. Sepolia rebuilds from block `8,587,019`; mainnet rebuilds from block `22,153,707`. The cache is never sufficient to release a private balance without phrase-derived verification. |

Reset and recovery replacement delete both profiles' encrypted databases under
the wallet-secret/reset barriers, so inactive-profile secrets cannot survive a
wallet replacement. The disposable public event cache is active-profile scoped.
Phrase rescan rederives deposit and replacement commitments from the phrase and
verifies the complete public event lineage rather than trusting old operations.

---

## Version History

What storage each released version expects to find:

### v0.1.0 / v0.1.1 (initial releases)

```
local:  encryptedApiKey, pendingTxRequests
sync:   address, displayAddress, chainName, networksInfo
```

### v0.2.0 (chat + auto-update)

```
local:  encryptedApiKey, pendingTxRequests, chatHistory
sync:   address, displayAddress, chainName, networksInfo,
        sidePanelMode, sidePanelVerified, isArcBrowser
```

### v1.0.0 (multi-account, vault key, private keys, seed phrases)

All keys listed above. Migration from v0.1.x/v0.2.0:

- `accounts` array created from legacy `address` by the serialized
  `migrateFromLegacyStorage()` in `accounts/legacyMigration.ts`. The update and UI
  fallback paths share one operation lock; stale or missing active-ID mirrors from older
  builds are repaired to the first intact account.
- `encryptedApiKey` → vault key system migrated on first unlock by `authHandlers.ts`

### v1.3.0 (agent password transaction signing, password type persistence)

New keys:

- `chrome.storage.session.passwordType` (optional)

Modified keys (dual-format support):

- `pkVault` entries now support vault-key encryption (`salt === ""`) in addition to password encryption (`salt !== ""`)

Migration from v1.0.0+:

- Private keys migrated from password encryption to vault-key encryption on
  first unlock with master password. At v1.3.0, seed phrases remained
  master-password encrypted; current code retains that V1 read path and also
  supports the V2 dedicated-mnemonic-key format documented above.
- Migration is idempotent and checks format before re-encrypting
- Both formats continue to work (backward compatible)
- Agent password can sign transactions after migration completes

### v3.5.0 (Optimism added as built-in chain)

No new keys. Migration touches existing `networksInfo` and `chainName`.

Migration from any prior version:

- `migrateCustomOptimismChain()` in `background/lifecycle/installUpdate.ts`
  runs from lifecycle composition on `onInstalled` reason `update`
- Scans `networksInfo` for any entry with `chainId === 10` keyed under a name other than `"Optimism"`
- Rekeys it to `"Optimism"` preserving the user's `rpcUrl` and `hidden` flag (custom `explorer`/`nativeCurrency` overrides are dropped — registry defaults take over since they are universal for OP)
- If `chainName` (the shared saved chain-context key) pointed at the old custom name, rewrites it to `"Optimism"` so the user's active chain doesn't silently revert to the default
- Idempotent: short-circuits when no non-canonical chainId-10 entry is found

### next (WalletConnect bridge + portfolio token hiding)

New keys:

- `chrome.storage.local.addressContacts` (optional local-only EVM address/label list; absence is an empty contact book)
- `chrome.storage.local.onboardingInitialization` (temporary, non-secret
  fresh-wallet setup transaction marker; absence is the normal idle state)
- `chrome.storage.local.walletConnectPendingRequests` (optional, additive)
- `chrome.storage.local.walletConnectChainId` (optional, additive)
- `chrome.storage.local.walletConnectStorageNamespace` (optional SDK identity
  epoch; absent preserves the legacy unprefixed store until wallet reset)
- `chrome.storage.local.sponsoredTransferIntents` (optional, bounded,
  vault-encrypted ERC-3009 retry state)
- `chrome.storage.local.hiddenPortfolioTokens` (optional, additive)
- `chrome.storage.local.pendingBatchTxRequests` (optional pending ERC-5792 queue)
- `chrome.storage.local.pendingWatchAssetRequests` (optional pending watch-asset queue)
- `chrome.storage.local.pendingAddChainRequests` (optional pending add-chain queue)
- `chrome.storage.local.pendingErc7715PermissionRequests` (optional pending ERC-7715 permission queue)
- `chrome.storage.local.erc7715PermissionGrants` (optional ERC-7715 grant records)
- `chrome.storage.local.bundleStatuses` (optional ERC-5792 status cache)
- `chrome.storage.local.pendingBridges` (optional bridge settlement queue)
- `chrome.storage.local.customDelegates` (optional EIP-7702 UI mirror)
- `chrome.storage.local.networkRpcUrls` (optional bounded Settings-only RPC history)
- `chrome.storage.local.recentlyReceivedTokens` (optional portfolio freshness overlay)
- `chrome.storage.local.portfolioHoldingsCache` (optional Holdings first-paint cache; absence refetches)
- `chrome.storage.local.sessionEncKey` (session-restore key half for "Never" auto-lock)
- `chrome.storage.local.passkeyUnlock` (optional local WebAuthn PRF wrappers; absence means biometric unlock is disabled)
- `chrome.storage.local.privacyVault` (optional encrypted Privacy Pools recovery; absence means Private mode has not initialized it yet)
- `chrome.storage.local.privacyRecoveryBackup` (optional non-secret key-ID/timestamp marker; absence means the current Shield identity has no verified explicit reveal/restore backup)
- `chrome.storage.local.walletHomeModeV1` (optional non-secret public/private presentation preference; absence means Public)
- IndexedDB `walletchan-privacy-v1` (optional bounded encrypted Privacy Pools
  operation records plus atomic next-deposit index)
- IndexedDB `walletchan-privacy-commitments-v1`,
  `walletchan-privacy-withdrawals-v1`, and `walletchan-privacy-ragequits-v1`
  (encrypted note lineage and restart-safe private/public exit operations)
- IndexedDB `walletchan-privacy-events-v1` (disposable public pool-event cache)
- IndexedDB `walletchan-privacy-portfolio-v1` (bounded encrypted private USD chart)
- `chrome.storage.local.swapTokenList:{chainId}` (optional cache; absence refetches)
- `chrome.storage.local.bungeeChains` and `bungeeTokens:{chainId}` (optional bridge metadata caches; absence refetches)
- Transient local prefixes: `addChainResult:`, `watchAssetResult:`, `batchTxAck:`,
  `batchTxResult:`, `capabilitiesResult:`, `callsStatusResult:`, and
  `erc7715PermissionResult:`
- Transient local key: `fiProgress:{txId}`

Modified keys:

- `seedGroups[*].backupPending?: true` is additive non-secret reminder metadata.
  Absence means no deferred-backup reminder; existing records are not rewritten.

- `pendingTxRequests`, `pendingSignatureRequests`, and
  `pendingBatchTxRequests` can include exact injected/WalletConnect provenance;
  Bankr rows also include an optional encrypted-credential generation tag.
  These fields are additive for storage decoding, but a legacy external/Bankr
  prompt without the authority needed by its route fails closed at confirmation.
- `encryptedSessionPassword` stores only `{ data, iv }`; the AES key half is
  stored separately in `chrome.storage.local.sessionEncKey`. Both are written
  only with native memory-backed session storage; browsers/forks without that
  API keep Never sessions in memory only across service-worker restarts.
- Passkey Never sessions use the same split-storage lifecycle but store only
  `encryptedSessionVaultKey`: an exact-size, AES-GCM-authenticated general-key
  capability bound to the current passkey record and master session. The PRF
  output, master password, API key, private keys, seed phrases, and dedicated
  mnemonic key are never included. There is no migration path because no
  released version contained passkey session state; old/missing discriminator
  records fail closed and session storage is ephemeral.
- Passkey and agent-factor removal revoke `sessionEncKey` before deleting the
  factor. The storage shapes are unchanged; leftover native-session
  ciphertext after a successful commit is non-restorable without this half.
- `pkVault` remains released V1 with no migration. Reads now reject unknown or
  malformed envelopes before cryptographic use. Historical duplicate IDs are
  readable only; any path that could rewrite or migrate them fails with zero
  writes so users retain recovery access without silently choosing a key.
- `selectedThemeId` is canonical in `chrome.storage.local`, not sync storage.
- Missing or invalid `chrome.storage.sync.autoLockTimeout` is initialized to
  15 minutes. An exact stored `0` remains an explicit Never choice; session
  restoration never treats absence or malformed data as Never.
- `mnemonicVault` supports legacy V1 password encryption and the V2 dedicated-mnemonic-key format. V2 is created/converted atomically during successful biometric setup; ordinary master-password unlock does not rewrite a V1 vault.
- `passkeyUnlock` V2 adds the independently wrapped mnemonic key. Existing V1 passkeys remain valid for general vault unlock and routine signing, but do not gain mnemonic access; users must remove/re-enable biometric unlock with the master password to upgrade that factor.
- `privacyVault` is additive. First password-master Shield access creates it
  atomically. A fresh assertion from a biometric factor that predates Shield
  creates an empty passkey-only scaffold, and Shield then fills the encrypted
  phrase without a password prompt. Password rotation rewraps the same privacy
  key and clears its passkey wrapper; verified passkey removal first adds a
  master wrapper when the compatibility record has only its passkey wrapper.
  Explicit reveal/restore stores only `privacyRecoveryBackup`; replacing an
  identity makes an older key-ID marker non-matching without interpreting it as
  proof of backup.
- `walletchan-privacy-v1` is additive. Missing means no prepared operation.
  Version 1 creates its stores on first access; it neither reads nor rewrites
  existing `chrome.storage` data.
- `txHistory` may include `broadcastUncertain: true` for a locally signed raw
  transaction whose deterministic hash is known but whose RPC response was
  lost. Old rows omit the marker and retain their previous receipt/drop logic.
- Non-critical metadata/image cache writes are best-effort and expired cache
  entries are actively pruned by `storage/cachePruner.ts` through the stable
  root facade.
- Chrome and Firefox manifests include `unlimitedStorage` to preserve headroom
  for wallet-critical persistent writes even when optional metadata caches grow.

Migration from any prior version:

- No eager migration is required. Missing `onboardingInitialization` is the
  normal state for every existing wallet and for onboarding while idle; the
  marker is created only when a new setup transaction starts. Missing
  `passkeyUnlock` means biometric unlock is not configured. Missing `privacyVault` means no privacy identity or biometric scaffold exists; password-master Shield access creates it lazily, while a fresh assertion from a pre-Shield biometric factor may first create an empty passkey-only scaffold. Missing IndexedDB `walletchan-privacy-v1` means no durable Shield operation and is created lazily without migrating Chrome storage. Neither path infers material from an account mnemonic. V1 passkey/mnemonic records stay readable; V1 → V2 conversion occurs only as one atomic mnemonic-vault + passkey commit after explicit master authorization and successful WebAuthn setup. A partial older state containing `encryptedVaultKeyMaster` plus only legacy `encryptedApiKey` is migrated atomically on the next master unlock; passkey/agent unlock fails clearly until that one-time password migration, and a transient migration-write failure still leaves the master-authenticated legacy credential usable/retryable. Before password rotation or passkey removal clears a factor, the master-wrapped general key must recover the current Bankr credential and every private/derived key with correct account bindings; V2 additionally validates its mnemonic master wrapper, authenticated key check, every phrase/group, and every derived seed-account address. A present privacy vault must also recover its authenticated privacy key and encrypted phrase before its master/passkey wrapper changes; a passkey-only scaffold requires its matching live biometric capability so a verified master wrapper can be added first. Password rotation atomically completes residual legacy API/`pkVault` migration before the old password stops working. Missing `autoLockTimeout` now resolves to 15 minutes while an exact stored `0` remains Never. Missing `walletConnectPendingRequests` resolves to an empty map, missing `walletConnectChainId` falls back to shared saved `chainName` context or an eligible visible chain, and missing `walletConnectStorageNamespace` deliberately retains the legacy WalletConnect SDK identity until a reset rotates it. Missing `sponsoredTransferIntents` means no ERC-3009 retry is pending. Missing `hiddenPortfolioTokens` resolves to no hidden tokens, missing cache keys are lazily refetched, missing `portfolioHoldingsCache` just shows the normal skeleton while live portfolio data loads, and legacy per-address hidden-token records are flattened lazily to the global list. Older pending requests with attested tab/origin fields continue through the injected-provider path; legacy/partial records lacking both those fields and exact WalletConnect metadata fail closed at confirmation rather than guessing authority. Fresh onboarding treats credential/wrapper/vault/account/seed-group/privacy records as authoritative and never clears them without a valid marker. If only disposable residue exists, it also deletes privacy-operation IndexedDB, clears old grants/routes/session mirrors, and rotates WalletConnect SDK identity before writing the marker, so cached ENS previews do not block setup and old peers cannot inherit a replacement wallet.

Safe signature review adds `"safe"` to the existing optional `accountType` in
`pendingSignatureRequests`. Existing entries remain readable, and no key or
required field changes. New Safe records are review/reject-only; direct-signer
confirmation and release remain denied. No migration is needed for this additive
account type value.

## Safe Bunker source bindings and operation journals

These are the current shared-source formats; UI flow is specified in
[SAFE_BUNKER_IMPLEMENTATION.md](./SAFE_BUNKER_IMPLEMENTATION.md). This documentation
cleanup changes no stored shape and requires no migration.

| Local key | Shape and purpose | Owner |
| --- | --- | --- |
| safeBunkerBindingsV2 | Optional `{ version: 2, entries: [{ header }] }`, at most 100 public source/chain identities. | safeBunker/record.ts, repository.ts, drafts.ts |
| safeBunkerJournalsV2 | Optional `{ version: 2, entries: [{ id, revision, cipher: { iv, ciphertext } }] }`; encrypted operations, exposure, deployment evidence and payer preference. | safeBunker/stateRepository.ts, stateCodec.ts, crypto.ts |
| safeBunkerInboxV1 | Bounded unsigned public request queue, with account/chain/CALLs and worker-authored provenance. | safeBunker/inbox.ts |
| safeBunkerRevertWarningsV1 | Optional array of at most 100 Bunker account IDs with a confirmed revert under their current owner; notification hints only. | safeBunker/revertWarning.ts, stateRepository.ts |
| safeBunkerPendingV1 | Array of `{ id, accountId, createdAt }`, merged with inbox by request ID; notification hints only. | safeBunker/pendingRequests.ts |

The V2 encrypted state additionally accepts optional `reconcileAfter`, a bounded
operation ID used only for fair five-operation reconciliation scheduling. Missing
means start with submitted operations; removed cursor IDs restart the scan.
It is checkpointed before each RPC attempt, omitted from public views and review
snapshot comparisons, and never grants authority. Old V2 journals load without
rewriting; there is no new key or eager migration.

Unsigned `safeBunkerInboxV1` entries additionally accept optional
`rejection: "user" | "invalid"`. Only the worker writes it, under the existing
Bunker/secret-operation/inbox locks, before result delivery. Failed delivery leaves
the marker for authenticated retry and cannot recreate an approval; connection
revocation preserves it. Successful publication removes the entry. Public pending
hints omit marked entries, and handoff rechecks current unmarked membership.
The reader retains the former 128 KiB CALL envelope bound to drain older accepted
entries. New writes and encrypted journals share the stricter canonical aggregate
250,000-hex-character limit, including each `0x` prefix. Permanent CALL validation
failures are terminalized; capacity, network and auth failures are retained.
No existing key is renamed or deleted. Rollback must retain readers for these
additive fields; older strict alpha readers cannot interpret newly written data.

The strict binding header contains id `bunker-source:<chainId>:<lowercaseFirstOwner>`,
seedGroupId, name, chainId, derivationVersion: 2, firstOwner and createdAt.
Missing binding/journal stores mean empty; malformed/future versions fail closed
without rewriting. The stable account ID is bunker:<chainId>:<lowercaseSafeAddress>.

The source phrase stays in normal mnemonicVault under seedGroupId. Normal
seedGroups.backupPending owns backup; no Bunker phrase/DEK/branch key/xpriv,
account backup flag or encrypted acknowledgment exists. savePhraseOnly supports
accountCount: 0 and deduplicates imports. Shared removal counts live regular and
Bunker accounts together. Either type preserves a referenced phrase; removing the
last account deletes the phrase and group. accountCount continues to count EOAs.

The general vault key encrypts journals with fresh 12-byte AES-GCM IVs and
AAD WalletChan.BunkerJournal.v2:<headerJson>:<revision>. State binds source,
chain, plan/address, owner/next indices, used/reserved owners, operations, recovery
and defaultPayer `{ id, address } | null`. Default payer is per Bunker account;
remembering it commits with the signed outer envelope before broadcast. Revisions
do not prevent full storage rollback. The general key alone does not authorize
mnemonic access or signing; those operations require live master authority.

Signatures and exact serialized deployment/execution bytes stay encrypted. The
plan's deploymentHash/raw/verifiedBlock are operational integrity, verification,
exact-retry and history-repair evidence. There is no separate recovery-details
record/export to back up or delete. Ordinary Activity deletion must not remove
these journals or exposure reservations.

Account rows carry type: safeBunker, bunkerId, seedGroupId, positive safe integer
chainId and derivationVersion: 2. Only a broadcast attempt may publish a new
pending row with optional deploymentPending: true. Hydration requires that exact
marker, account/header/source bindings and the authenticated signed factory
transaction. Canonical activation writes account/journal together and clears the
flag. Public pending metadata never enables owner execution.

Find existing is read-only; owner-search hints expire in memory after ten minutes.
Explicit Add existing verifies source/current owner/full configuration at a
confirmed block and stores a canonical block anchor, without requiring the
original deployment hash or forcing a rotation. Known exposure/operations and
reserved successors are retained. Discovery checks up to 64 owner indices per
page without historical log scanning or signing.

Every journal write atomically projects safeBunkerRevertWarningsV1 and
safeBunkerPendingV1 under the existing
secret-storage lock. The index omits submitted outer envelopes/hashes, including
ambiguous submissions. An authenticated load rebuilds it idempotently without
rewriting journal ciphertext. The locked badge may read hints but receives no
calls/origins/payer/signature data or authority. The warning is derived from
`reverted` operations whose reviewed owner index matches the current owner index.
The encrypted journal accepts this additional operation status without changing
the V2 envelope. Missing public warning metadata means empty; authenticated
index synchronization rebuilds it idempotently without modifying ciphertext.
Compaction retains the current warning evidence and unpublished failure results.
Writes also compact below ninety operations when serialized byte size requires
it, within the unchanged 512 KiB plaintext limit. The latest receipt is retained;
ten recent receipts are preferred when space permits. Unresolved signatures and
signed invalidations under the current owner are never discarded. Capacity
checks reserve 32 KiB for recovery/status updates and the future raw EOA envelope
before its owner signature is saved. Compaction and public index projections
commit together; Activity remains independent. There is no shape/key migration.

Only explicit master recovery may replace an orphaned `plan.verifiedBlock` after
full pinned infrastructure/configuration and confirmed-block hash revalidation.
It preserves signature/envelope/reservation evidence, restores signed invalidated
operations to outstanding state and starts owner matching with `exposureUnknown`.
Normal review remains blocked until a confirmed recovery rotation. A failed
authority/hash/auth check commits no replacement proof.
Earlier-build signed operations bearing the fixed revert marker recover their
transaction hash from Activity and upgrade only after canonical receipt checks;
missing history is left unresolved rather than inventing evidence.
A reverted attempt releases its successor reservation when no other live operation
reserves it, so the next execution can still rotate n to n+1. Removal and reset
clear the warning projection; no ordinary wallet/auth shape changes.

Unsigned rejection commits before acknowledgment/result delivery. Existing
optional resultPublished/published flags retain pending delivery across restart
and compaction; reconciliation retries before chain reads. Updates merge into
fresh state rather than overwriting concurrent reviews. Missing flags mean pending
delivery, handled idempotently.

History accepts optional safeBunkerMeta with kind, public user calls and public
old/new-owner/index rotation metadata. Payer execution rows reuse safeExecutionMeta.
Deployment rows carry optional safeDeploymentMeta `{ safeAddress, payerAddress }`.
Safe/payer rows share transaction hash but retain separate account IDs/status and
external gas attribution. Initializer, signatures and raw envelopes are never
projected. IndexedDB retention includes these additive snapshots; missing metadata
remains readable and can be repaired from authenticated journals.

Limits are 100 bindings, 100 operations per journal, 99 user CALLs, 512 KiB
plaintext state and 4,096 known owners. Compaction retains unresolved effects,
unpublished results and ten recent receipt anchors. Explicit Bunker removal deletes
its binding and journal, with its account in the same local-storage commit. The
shared accounts/seedRemoval.ts coordinator clears leftover source bindings/journals,
seedGroups metadata and mnemonicVault entry on the last regular-or-Bunker account
removal, preserving V2 vault wrappers and incrementing its revision. Pending hints
for deleted journals are removed; Activity history remains. No key/shape migration
or automatic sweeping of previously orphaned phrases is performed. Reset blocks
unresolved exposure or submitted
unactivated deployment. All Bunker keys belong to reset/onboarding manifests.
Normal mnemonic/auth/recovery-factor formats remain unchanged. Incompatible
dedicated-phrase alpha data has no dual reader or conversion.

### Safe Bunker ERC-4337 additions

The existing encrypted safeBunkerJournalsV2 codec accepts optional
review.feePayment (exact unsigned UserOperation, selected token, maximum fee,
balance/sufficiency, bounded approval and validity) and operation.userOperationHash.
Real owner signatures remain exclusively in the encrypted signature field; renderers
receive a public fee summary only. Missing fields retain the older decoder
meaning. No new key, deletion or eager ciphertext migration is required.
Default payer may identify this Bunker itself; null resolves to self by default.
Remembered EOA defaults remain unchanged until explicitly replaced.
Module-free Bunkers and upgrade operations are unsupported.
See [SAFE_BUNKER_4337.md](./SAFE_BUNKER_4337.md) for the required module profile.

## Signature history migration

Signature history starts with the first recorded signature after this update.
The v4 upgrade creates signature and account stores additively; no previous off-chain signature history exists to
migrate. The general vault key encrypts entries and password rotation rewraps
that same key. Wallet reset explicitly clears all three signature stores through
`background/composition/dataRoutes.ts`; ordinary transaction-history clear does
not clear signatures. Removed-account history remains available in All accounts
exports until explicitly cleared, retained out, or reset.

### Per-tab selection quota recovery

Tab IDs belong to this browser, so new `tabAccounts` writes use local storage.
The owning repository copies legacy sync data under `local:tabAccounts` before
using it. Failed local writes leave the legacy map untouched and fail the read;
an existing local map is authoritative, including `{}`, and cannot be replaced
by a stale synced copy. The released sync key is retained read-only for one
release cycle. Migration runs on worker startup/update and lazily on every read
so unpacked-extension reloads recover too. No wallet unlock/decryption is needed.
All readers/writers remain behind the account facade.

Signature storage normalizes shared account metadata; public API entries hydrate
address/type on read, and export schema v2 groups signatures by account ID. This
feature is unreleased; existing local development rows have been normalized,
and the temporary conversion module and UI route are removed.

Bunker operation journals additionally accept optional `swapMeta` using the
existing bounded four-field SwapMeta display shape (sell/buy symbol and logo).
Absence remains normal for earlier journals. Only internal wallet transaction
provenance may carry it; recovery/external requests cannot. No key/version or
eager ciphertext migration is introduced. Existing Activity SwapMeta is reused.

### Bunker Send display metadata and native MAX intent

The existing encrypted `safeBunkerJournalsV2` operation shape additionally accepts
optional `transferMeta` (the existing Activity recipient/amount/symbol/logo shape)
and `nativeMax: { limit: string }`. The cap is a positive uint256 decimal and
requires one native CALL; its calldata remains immutable. Both require internal wallet
transaction provenance and cannot coexist with swap metadata or recovery.
Earlier journals without either field remain valid. No new key, version bump,
or eager migration is needed. Unsigned review may update the call value and
matching display amount within the cap; it cannot rewrite a signed intent.
Public summaries expose only the MAX flag, not a new authority field. History
reuses the existing optional TransferMeta shape.

### Resumable Bunker swaps and group metadata

`safeBunkerJournalsV2` operations may additionally contain `swapContext` with
strict sell/buy token address, name, symbol, decimals, positive uint256 base-unit
amount, finite nonnegative display price, bounded logo, and slippage BPS. It is
allowed only beside matching internal-wallet `swapMeta`. No consent, private key,
credential or signed material is added. Public unlocked views project these
review inputs. Group members accept optional `swapMeta`, `transferMeta` and
`swapContext`, validated under the same provenance/shape rules and retained when
separating. Old member records remain valid; no new key/version/eager migration
is introduced. Old unsigned swaps lacking context must be recreated for review.
Native MAX accepts calldata while preserving its bytes and original value cap.

### Bunker onboarding completeness

No new storage key or persisted shape is introduced. The existing onboarding
initialization marker owns password/source setup until a Bunker account commits.
Structural completeness now checks a Safe Bunker account's seedGroupId against
seedGroups/mnemonicVault, and bunkerId/chain/source against safeBunkerBindingsV2
and safeBunkerJournalsV2. Existing valid V2 Bunkers already satisfy these
references, so no migration is required. Unmarked incomplete Bunker records stay
protected as authoritative data; owned incomplete setup may use normal rollback.
Already committed accounts survive cancellation or later network failures.
