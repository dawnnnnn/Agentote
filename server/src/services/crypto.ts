import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/**
 * Decode a 32-byte AES-256-GCM key from base64url or standard base64.
 */
export function decodeE2eKey(raw: string): Buffer {
  const normalized = raw.replace(/-/g, "+").replace(/_/g, "/");
  const pad = normalized.length % 4 === 0 ? "" : "=".repeat(4 - (normalized.length % 4));
  const buf = Buffer.from(normalized + pad, "base64");
  if (buf.length !== 32) {
    throw new Error(`Invalid E2EE key length: expected 32 bytes, got ${buf.length}`);
  }
  return buf;
}

/**
 * Encrypt UTF-8 plaintext using AES-256-GCM.
 * Wire layout: base64(12-byte IV || ciphertext || 16-byte GCM auth tag),
 * matching Apple CryptoKit AES.GCM.SealedBox.combined and WebCrypto AES-GCM.
 */
export function encryptBox(key: Buffer, plaintext: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, encrypted, tag]).toString("base64");
}

/**
 * Decrypt a base64(12-byte IV || ciphertext || 16-byte GCM auth tag) box.
 */
export function decryptBox(key: Buffer, boxBase64: string): string {
  const raw = Buffer.from(boxBase64, "base64");
  if (raw.length < 12 + 16) {
    throw new Error("Invalid E2EE box: too short");
  }
  const iv = raw.subarray(0, 12);
  const tag = raw.subarray(raw.length - 16);
  const ciphertext = raw.subarray(12, raw.length - 16);
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return decrypted.toString("utf8");
}
