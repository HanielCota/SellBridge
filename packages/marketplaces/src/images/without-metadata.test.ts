import { crc32 } from "node:zlib";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { withoutMetadata } from "./without-metadata.ts";

const PNG_SIGNATURE_LENGTH = 8;
const IHDR_CHUNK_LENGTH = 25;
const METADATA_CHUNK_TYPES = ["tEXt", "iTXt", "zTXt", "eXIf", "iCCP", "caBX"];

function pngChunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const typeAndData = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(crc32(typeAndData));
  return Buffer.concat([length, typeAndData, checksum]);
}

function chunkTypes(png: Buffer): string[] {
  const types: string[] = [];
  let offset = PNG_SIGNATURE_LENGTH;

  while (offset + 8 <= png.length) {
    const length = png.readUInt32BE(offset);
    types.push(png.toString("latin1", offset + 4, offset + 8));
    offset += 12 + length;
  }

  return types;
}

/** A PNG the way an image AI may send it: EXIF, XMP, an ICC profile, a text chunk and a C2PA block. */
async function aiPhotoWithMetadata(): Promise<Buffer> {
  const encoded = await sharp({
    create: { width: 64, height: 48, channels: 3, background: "#d6457a" },
  })
    .withExif({ IFD0: { Software: "image-ai", ImageDescription: "generated" } })
    .withXmp('<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF/></x:xmpmeta>')
    .withIccProfile("p3")
    .png()
    .toBuffer();
  const headerEnd = PNG_SIGNATURE_LENGTH + IHDR_CHUNK_LENGTH;
  return Buffer.concat([
    encoded.subarray(0, headerEnd),
    pngChunk("tEXt", Buffer.from("Software\0image-ai", "latin1")),
    pngChunk("caBX", Buffer.from("c2pa-manifest", "latin1")),
    encoded.subarray(headerEnd),
  ]);
}

describe("withoutMetadata", () => {
  it("keeps a PNG of the same size with no metadata left in it", async () => {
    const photo = await aiPhotoWithMetadata();
    const before = await sharp(photo).metadata();
    expect([before.exif, before.xmp, before.icc].every((block) => block !== undefined)).toBe(true);
    expect(chunkTypes(photo)).toEqual(expect.arrayContaining(["tEXt", "caBX"]));

    const clean = await withoutMetadata(photo);

    const after = await sharp(clean).metadata();
    expect(after.format).toBe("png");
    expect({ width: after.width, height: after.height }).toEqual({ width: 64, height: 48 });
    expect(after.exif).toBeUndefined();
    expect(after.xmp).toBeUndefined();
    expect(after.icc).toBeUndefined();
    expect(after.comments).toBeUndefined();
    expect(chunkTypes(clean).filter((type) => METADATA_CHUNK_TYPES.includes(type))).toEqual([]);
  });

  it("turns the pixels by the EXIF orientation before dropping it", async () => {
    const sideways = await sharp({
      create: { width: 60, height: 20, channels: 3, background: "#ffffff" },
    })
      .withMetadata({ orientation: 6 })
      .jpeg()
      .toBuffer();

    const clean = await withoutMetadata(sideways);

    const after = await sharp(clean).metadata();
    expect({ width: after.width, height: after.height }).toEqual({ width: 20, height: 60 });
    expect(after.orientation).toBeUndefined();
  });
});
