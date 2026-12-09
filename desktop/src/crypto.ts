function decodeBase64Flexible(raw: string): Uint8Array {
  const normalized = raw.replace(/-/g, "+").replace(/_/g, "/");
  const pad = normalized.length % 4 === 0 ? "" : "=".repeat(4 - (normalized.length % 4));
  const bin = atob(normalized + pad);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

function encodeBase64(bytes: Uint8Array): string {
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

export async function importE2eKey(rawKey: string): Promise<CryptoKey> {
  const bytes = decodeBase64Flexible(rawKey);
  if (bytes.length !== 32) {
    throw new Error(`Invalid E2EE key length: expected 32 bytes, got ${bytes.length}`);
  }
  return crypto.subtle.importKey("raw", bytes, { name: "AES-GCM" }, false, [
    "encrypt",
    "decrypt",
  ]);
}

export async function encryptBox(key: CryptoKey, plaintext: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(plaintext);
  const cipherBuf = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, encoded);
  const cipherBytes = new Uint8Array(cipherBuf);
  const combined = new Uint8Array(12 + cipherBytes.length);
  combined.set(iv, 0);
  combined.set(cipherBytes, 12);
  return encodeBase64(combined);
}

export async function decryptBox(key: CryptoKey, boxBase64: string): Promise<string> {
  const combined = decodeBase64Flexible(boxBase64);
  if (combined.length < 12 + 16) {
    throw new Error("Invalid E2EE box: too short");
  }
  const iv = combined.subarray(0, 12);
  const cipher = combined.subarray(12);
  const plainBuf = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, cipher);
  return new TextDecoder().decode(plainBuf);
}
