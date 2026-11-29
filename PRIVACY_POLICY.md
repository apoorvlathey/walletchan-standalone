# Privacy Policy

**Last updated:** November 29, 2026

WalletChan is an Ethereum and EVM browser wallet. It supports local private-key
and seed-phrase accounts, Ledger and Trezor hardware accounts, view-only
accounts, imported Safe multisigs, Safe Bunkers and optional Bankr remote
signing. The data used depends on the accounts and features you choose.

## Data stored on your device

WalletChan stores wallet data in browser extension storage and IndexedDB:

- **Encrypted secrets:** imported private keys, seed phrases, optional Bankr
  credentials and Privacy Pools recovery material. Hardware keys remain on
  the Ledger or Trezor; WalletChan does not receive their recovery phrase.
- **Account metadata:** addresses, labels, seed-group relationships, public
  hardware derivation/device metadata and Safe configuration. Bunkers retain
  source references and encrypted operational records needed to resolve signed
  transactions and owner rotation.
- **Settings and connections:** network/RPC configuration, theme, auto-lock,
  contacts, token preferences, approved dapps and WalletConnect sessions.
  Per-tab account choices stay local to the device; some non-secret global
  preferences use browser sync storage.
- **Activity:** local transaction records and encrypted signed-message content,
  including relevant app, network and time. Signed-message history does not
  contain returned signature bytes or wallet credentials. Message content can
  itself contain private information.
- **Optional feature state:** Bankr chat conversations, browsing bookmarks,
  cached public metadata and Privacy Pools operation/recovery state.

A signed-message record indicates authorization for release, not proof that a
service received it or that an onchain action occurred. Older offchain messages
and operations created outside WalletChan are not backfilled.

## Services contacted by wallet features

WalletChan does not add behavioral analytics or advertising trackers. Normal
wallet features still send information to services needed for their operation.
Providers can observe requests, public wallet addresses and ordinary network
metadata such as your IP address, subject to their own policies.

| Feature/service | Information used | Purpose |
| --- | --- | --- |
| Configured blockchain RPCs | Addresses, chain queries, contract calls and signed transaction submissions | Read balances/state, estimate or simulate and submit transactions |
| WalletChan APIs and upstream portfolio, price, token and contract-data services | Addresses, chains, token contracts and requested public metadata | Portfolio, prices, labels, calldata and clear-signing information |
| Swap, bridge and gas services, including Pimlico | Route/quote parameters, accounts and transaction or UserOperation details required for the request | Quotes, fee-token payment, simulation, submission and status |
| Safe configuration/transaction services | Public Safe addresses, configuration, proposals and owner confirmations | Discover and manage imported Safe accounts |
| WalletConnect relays | Session and request messages through the WalletConnect protocol | Connect the wallet to a paired dapp |
| Name, image, domain-reputation and gateway services | Requested names, domains, content identifiers and image URLs | Resolve recipients/web content, check reputation and display metadata |
| Privacy Pools ASP and relayers | Public deposit/association queries and the proof, destination and fee data required by the selected withdrawal route | Pool synchronization, eligibility and withdrawal submission |
| Bankr API | An added Bankr account's API credential, requested signing/transaction details and chat content when used | Optional remote signing, submission and chat |

Transactions and other onchain actions become public blockchain records.
Signing content is sent to the dapp or service that requested the signature.
Local signing keys, seed phrases and wallet vault keys are not sent with those
requests. A configured custom RPC or gateway is an external service you choose.

### Trezor Suite

User-initiated Trezor connection or signing communicates with Trezor Suite Web
at `suite.trezor.io` or Suite Desktop's local connection. Suite handles device
discovery, wallet selection, PIN/passphrase entry and approval, with its own
privacy settings and policies. WalletChan receives public account information
and signing results, not the device PIN, passphrase, recovery phrase or private
keys. Trezor connection and signing are Chromium-only.

### Decentralized browsing

Resolving or opening a decentralized name can contact the selected resolver,
RPC, public gateway or optional local Kubo service. Those requests can reveal
the requested name/content to that service. They are separate from behavioral
analytics. Privacy Pools also has its own public-deposit, relayer and recovery
privacy tradeoffs; a public exit can link a deposit to its recipient.

## Retention and export

Local wallet data remains until you remove it through the relevant controls,
reset the wallet or remove its browser storage. History has retention limits:
settled transactions are limited to 1,000 per account/network and 50 MiB total,
while unresolved processing records are preserved. Signed-message history is
limited to 10,000 entries and 25 MiB; oldest records are removed first.

**Settings → Data and privacy → Activity History** exports retained transactions
and signed-message content as JSON. The downloaded JSON contains decrypted
private activity; protect the file yourself. It excludes returned signature
bytes, raw signed transactions, full transaction calldata and credentials.
Password changes preserve activity history.

External providers and dapps have their own retention and deletion policies.
Clearing local WalletChan data cannot erase their records or blockchain data.

## Delete local data

- Use **Clear Transaction History** or **Clear Signature History** under
  **Settings → Data and privacy**, select accounts and confirm the deletion.
  The controls are independent. Clearing a signature record does not revoke it.
- Use **Clear Chat History** to remove local Bankr conversations.
- Remove accounts through their account controls after verifying backups.
- Full wallet reset removes accounts, encrypted wallet data, connections,
  activity and privacy state. Unresolved irreversible operations can block reset.

Retain the current installation and recovery material while resolving uncertain
transactions. Clearing ordinary Activity does not delete Bunker operational
records or cancel onchain effects. Never reset solely to retry a pending action.

## Security

Local wallet secrets use encrypted vaults protected by the master password and
supported optional unlock factors. Password-based key derivation uses
PBKDF2-SHA-256 with 600,000 iterations; vault encryption uses AES-256-GCM.
WalletChan does not send your wallet password to remote signing or data
services. Hardware approvals remain on the device. Auto-lock is configurable.

The extension's code is bundled with the extension. External sites, services
and Trezor Suite operate separately under their own terms and policies.

## Children

WalletChan is not intended for children under 13. We do not knowingly collect
personal information from children.

## Changes and contact

Policy updates appear here with a revised date. For questions, contact
[@walletchan_](https://x.com/walletchan_) or open an issue in the
[WalletChan repository](https://github.com/walletchan/walletchan).

WalletChan is open source; its source and security documentation are available
in the repository.
