/** History-only size policy; secret/vault decryption retains its smaller bound. */
import { encryptWithVaultKey } from "../crypto";
import { decodeBase64Bounded, decodeBase64Exact } from "../cryptography/base64";
import type { EncryptedData } from "../crypto";

// Provider intake allows 524,288 JSON characters. UTF-8 can use three bytes
// per UTF-16 code unit; reserve room for the history identity and metadata too.
export const MAX_SIGNATURE_PAYLOAD_BYTES = 2 * 1024 * 1024;

export async function encryptSignaturePayload(key: CryptoKey, plaintext: string): Promise<EncryptedData> {
  if (new TextEncoder().encode(plaintext).byteLength > MAX_SIGNATURE_PAYLOAD_BYTES) {
    throw new Error("Signed message is too large to record safely");
  }
  return encryptWithVaultKey(key, plaintext);
}

/** Reads both existing small records and full-size accepted Unicode payloads. */
export async function decryptSignaturePayload(key: CryptoKey, encrypted: EncryptedData): Promise<string | null> {
  try {
    if (encrypted?.salt !== "") return null;
    const iv = decodeBase64Exact(encrypted.iv, 12);
    const ciphertext = decodeBase64Bounded(encrypted.ciphertext, 16, MAX_SIGNATURE_PAYLOAD_BYTES + 16);
    if (!iv || !ciphertext) return null;
    const plaintext = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: iv.buffer as ArrayBuffer }, key, ciphertext.buffer as ArrayBuffer,
    );
    return new TextDecoder().decode(plaintext);
  } catch {
    return null;
  }
}
