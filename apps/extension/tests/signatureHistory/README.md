# Signature history tests

These tests mirror `src/chrome/signatureHistory/`:

- `repository.test.ts`: additive v2-to-v4 history preservation, encrypted
  identity binding, shared account metadata, session revocation, export,
  duplicate suppression, byte retention, independent clearing and reset.
- `encryption.test.ts`: accepted Unicode messages across all five signer
  projections, bounded encryption/decryption, existing small ciphertext,
  ciphertext tampering and unchanged wallet-secret decryption limits.

The release security runner discovers both files recursively. Real Ledger and
Trezor approval, connection and display acceptance still require devices.
