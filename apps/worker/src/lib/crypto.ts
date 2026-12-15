import crypto from "node:crypto";

function getKeyBuffer(): Buffer {
  const raw = process.env.TOKEN_ENCRYPTION_KEY?.trim() || "";
  if (raw.length === 64 && /^[0-9a-fA-F]+$/.test(raw)) {
    return Buffer.from(raw, "hex");
  }
  if (raw.length >= 32) {
    return crypto.createHash("sha256").update(raw).digest();
  }
  throw new Error(
    "TOKEN_ENCRYPTION_KEY belum diatur di .env (harus 64 karakter hex / 32 byte)"
  );
}

/**
 * Enkripsi token OAuth menggunakan AES-256-GCM sebelum disimpan ke Supabase.
 */
export function encryptSecret(plaintext: string): string {
  const key = getKeyBuffer();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("base64url")}.${tag.toString("base64url")}.${encrypted.toString("base64url")}`;
}

export function decryptSecret(encoded: string): string {
  const parts = encoded.split(".");
  if (parts.length !== 3) {
    throw new Error("Format token terenkripsi tidak valid");
  }
  const key = getKeyBuffer();
  const iv = Buffer.from(parts[0], "base64url");
  const tag = Buffer.from(parts[1], "base64url");
  const ciphertext = Buffer.from(parts[2], "base64url");
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([
    decipher.update(ciphertext),
    decipher.final(),
  ]).toString("utf8");
}
