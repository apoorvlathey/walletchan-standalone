import assert from "node:assert/strict";
import test from "node:test";
import { encryptWithVaultKey, decryptWithVaultKey } from "../../src/chrome/crypto";
import { decryptSignaturePayload, encryptSignaturePayload, MAX_SIGNATURE_PAYLOAD_BYTES } from "../../src/chrome/signatureHistory/encryption";
import { pendingSignatureHistoryEntry, jsonSafe } from "../../src/chrome/signatureHistory/model";
import { validateSignatureRequestPayload } from "../../src/chrome/provider/signatureValidation";
import { MAX_SIGNATURE_PAYLOAD_CHARS } from "../../src/chrome/provider/limits";

test("all signer history projections preserve accepted Unicode without widening secret bounds", async () => {
  const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  const address = `0x${"11".repeat(20)}`;
  const payload = "漢".repeat(MAX_SIGNATURE_PAYLOAD_CHARS - 1024);
  const params = [payload, address];
  assert.equal(validateSignatureRequestPayload("personal_sign", params).valid, true);
  for (const type of ["privateKey", "seedPhrase", "bankr", "ledger", "trezor"] as const) {
    const entry = pendingSignatureHistoryEntry({ id: type, origin: "WalletChan", favicon: null,
      chainName: "Ethereum", timestamp: 1, signature: { method: "personal_sign", params, chainId: 1 } },
      { id: type, address, type, createdAt: 1 } as Parameters<typeof pendingSignatureHistoryEntry>[1]);
    const plaintext = jsonSafe(entry);
    const encrypted = await encryptSignaturePayload(key, plaintext);
    assert.equal(await decryptSignaturePayload(key, encrypted), plaintext);
    assert.equal(await decryptWithVaultKey(key, encrypted), null);
  }
  const old = await encryptWithVaultKey(key, '{"id":"existing-small-row"}');
  assert.equal(await decryptSignaturePayload(key, old), '{"id":"existing-small-row"}');
});

test("history encryption fails closed on oversize, tampering and wrong keys", async () => {
  const newKey = () => crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  const key = await newKey();
  await assert.rejects(encryptSignaturePayload(key, "a".repeat(MAX_SIGNATURE_PAYLOAD_BYTES + 1)), /too large/);
  const encrypted = await encryptSignaturePayload(key, "bounded history");
  assert.equal(await decryptSignaturePayload(await newKey(), encrypted), null);
  assert.equal(await decryptSignaturePayload(key, { ...encrypted, salt: "unexpected" }), null);
  const bytes = Buffer.from(encrypted.ciphertext, "base64"); bytes[0] ^= 1;
  assert.equal(await decryptSignaturePayload(key, { ...encrypted, ciphertext: bytes.toString("base64") }), null);
  const oversized = await encryptWithVaultKey(key, "a".repeat(MAX_SIGNATURE_PAYLOAD_BYTES + 1));
  assert.equal(await decryptSignaturePayload(key, oversized), null);
});
