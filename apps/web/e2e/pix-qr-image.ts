import { createHash } from "node:crypto";
import { crc32, deflateSync } from "node:zlib";

/**
 * A QR-looking PNG for the fake Asaas: three finder squares and modules drawn from the payload's
 * hash. It is not scannable (the test site never takes real money); it only looks like the real
 * image in the browser tests and prints.
 */
const MODULES = 29;
const QUIET_ZONE = 4;
const MODULE_PIXELS = 8;
const FINDER_SIZE = 7;
const BLACK = 0;
const WHITE = 255;

function isFinder(row: number, column: number): boolean | null {
  const corners = [
    [0, 0],
    [0, MODULES - FINDER_SIZE],
    [MODULES - FINDER_SIZE, 0],
  ];
  for (const [top, left] of corners) {
    if (top === undefined || left === undefined) continue;
    const offsetRow = row - top;
    const offsetColumn = column - left;
    if (
      offsetRow < -1 ||
      offsetRow > FINDER_SIZE ||
      offsetColumn < -1 ||
      offsetColumn > FINDER_SIZE
    )
      continue;
    if (
      offsetRow === -1 ||
      offsetRow === FINDER_SIZE ||
      offsetColumn === -1 ||
      offsetColumn === FINDER_SIZE
    )
      return false;
    const ring = Math.min(
      offsetRow,
      offsetColumn,
      FINDER_SIZE - 1 - offsetRow,
      FINDER_SIZE - 1 - offsetColumn,
    );
    return ring !== 1;
  }
  return null;
}

function moduleIsDark(row: number, column: number, seed: Buffer): boolean {
  const finder = isFinder(row, column);
  if (finder !== null) return finder;
  const index = row * MODULES + column;
  const byte = seed[index % seed.length] ?? 0;
  return ((byte >> (index % 8)) & 1) === 1;
}

function chunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, checksum]);
}

/** The PNG, in base64 without the `data:` prefix, as Asaas's `encodedImage`. */
export function fakePixQrPngBase64(payload: string): string {
  const seed = createHash("sha512").update(payload).digest();
  const side = (MODULES + QUIET_ZONE * 2) * MODULE_PIXELS;
  const rows: Buffer[] = [];
  for (let pixelRow = 0; pixelRow < side; pixelRow += 1) {
    const row = Buffer.alloc(side + 1, WHITE);
    row[0] = 0;
    const moduleRow = Math.floor(pixelRow / MODULE_PIXELS) - QUIET_ZONE;
    for (let pixelColumn = 0; pixelColumn < side; pixelColumn += 1) {
      const moduleColumn = Math.floor(pixelColumn / MODULE_PIXELS) - QUIET_ZONE;
      const inside =
        moduleRow >= 0 && moduleRow < MODULES && moduleColumn >= 0 && moduleColumn < MODULES;
      if (inside && moduleIsDark(moduleRow, moduleColumn, seed)) row[pixelColumn + 1] = BLACK;
    }
    rows.push(row);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(side, 0);
  header.writeUInt32BE(side, 4);
  header.writeUInt8(8, 8);
  header.writeUInt8(0, 9);
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(Buffer.concat(rows))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
  return png.toString("base64");
}
