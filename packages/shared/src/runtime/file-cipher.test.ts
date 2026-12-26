import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createFileCipher } from "./file-cipher.ts";

const key = randomBytes(32).toString("base64");
const label = Buffer.from("%PDF-1.7 Rua das Flores, 10");
const UNREADABLE = "Não foi possível abrir este arquivo";

describe("createFileCipher", () => {
  it("gives the same bytes back to the record that owns the file", () => {
    const cipher = createFileCipher(key);

    const encrypted = cipher.encrypt(label, "parcel-a");

    expect(encrypted.includes("Rua das Flores")).toBe(false);
    expect(cipher.decrypt(encrypted, "parcel-a").equals(label)).toBe(true);
  });

  it("refuses a file moved to another record", () => {
    const cipher = createFileCipher(key);

    const encrypted = cipher.encrypt(label, "parcel-a");

    expect(() => cipher.decrypt(encrypted, "parcel-b")).toThrow(UNREADABLE);
  });

  it("refuses changed bytes", () => {
    const cipher = createFileCipher(key);
    const encrypted = cipher.encrypt(label, "parcel-a");
    const last = encrypted.length - 1;

    encrypted.writeUInt8(encrypted.readUInt8(last) ^ 0xff, last);

    expect(() => cipher.decrypt(encrypted, "parcel-a")).toThrow(UNREADABLE);
  });

  it("refuses a file written with another key", () => {
    const encrypted = createFileCipher(key).encrypt(label, "parcel-a");
    const other = createFileCipher(randomBytes(32).toString("base64"));

    expect(() => other.decrypt(encrypted, "parcel-a")).toThrow(UNREADABLE);
  });

  it.each([Buffer.alloc(0), Buffer.from("%PDF-1.7 never encrypted, long enough")])(
    "refuses bytes it did not write",
    (bytes) => {
      expect(() => createFileCipher(key).decrypt(bytes, "parcel-a")).toThrow(UNREADABLE);
    },
  );
});
