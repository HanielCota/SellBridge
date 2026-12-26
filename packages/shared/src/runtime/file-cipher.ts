import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { parseEncryptionKey } from "./encryption-key.ts";
import { AppError } from "./errors.ts";

const ALGORITHM = "aes-256-gcm";
const VERSION = 1;
const VERSION_BYTES = 1;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const HEADER_BYTES = VERSION_BYTES + IV_BYTES + TAG_BYTES;

export interface FileCipher {
  /** `owner` is the record the file belongs to: the bytes open under no other one. */
  encrypt(bytes: Uint8Array, owner: string): Buffer;
  /** @throws {AppError} CONFIGURATION when the bytes were changed, moved or use another key. */
  decrypt(encrypted: Uint8Array, owner: string): Buffer<ArrayBuffer>;
}

function unreadableFile(cause: unknown): AppError {
  return new AppError("CONFIGURATION", "Não foi possível abrir este arquivo. Envie-o de novo.", {
    cause,
  });
}

/**
 * AES-256-GCM for file bytes, with a random IV per file. Layout: version, IV, auth tag, data. The
 * owner is authenticated with the data, so a file copied to another record does not open there.
 */
export function createFileCipher(base64Key: string): FileCipher {
  const key = parseEncryptionKey(base64Key);
  return {
    encrypt(bytes, owner) {
      const iv = randomBytes(IV_BYTES);
      const cipher = createCipheriv(ALGORITHM, key, iv, { authTagLength: TAG_BYTES });
      cipher.setAAD(Buffer.from(owner, "utf8"));
      const data = Buffer.concat([cipher.update(bytes), cipher.final()]);
      return Buffer.concat([Buffer.from([VERSION]), iv, cipher.getAuthTag(), data]);
    },
    decrypt(encrypted, owner) {
      const file = Buffer.from(encrypted);
      if (file.length < HEADER_BYTES || file[0] !== VERSION) {
        throw unreadableFile(new Error("malformed encrypted file"));
      }
      const iv = file.subarray(VERSION_BYTES, VERSION_BYTES + IV_BYTES);
      const tag = file.subarray(VERSION_BYTES + IV_BYTES, HEADER_BYTES);
      try {
        const decipher = createDecipheriv(ALGORITHM, key, iv, { authTagLength: TAG_BYTES });
        decipher.setAAD(Buffer.from(owner, "utf8"));
        decipher.setAuthTag(tag);
        return Buffer.concat([decipher.update(file.subarray(HEADER_BYTES)), decipher.final()]);
      } catch (error) {
        throw unreadableFile(error);
      }
    },
  };
}
