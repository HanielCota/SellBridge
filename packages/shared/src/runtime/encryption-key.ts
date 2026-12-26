import { configurationError } from "./errors.ts";

const KEY_BYTES = 32;

/** The AES-256 key every cipher of the app is built from. */
export function parseEncryptionKey(base64Key: string): Buffer {
  const key = Buffer.from(base64Key, "base64");
  if (key.length !== KEY_BYTES) {
    throw configurationError("TOKEN_ENCRYPTION_KEY deve ter 32 bytes em base64");
  }
  return key;
}
