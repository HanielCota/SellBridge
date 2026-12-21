/** Pixels of the square drawn on the picking list: sharp at its 16 mm, small in the file. */
const PHOTO_PIXELS = 240;
const PHOTO_TIMEOUT_IN_MS = 8000;
const MAX_PHOTO_BYTES = 10 * 1024 * 1024;
const PHOTO_JPEG_QUALITY = 0.82;
/** Photos asked at the same time; the rest wait their turn. */
const PHOTO_BATCH_SIZE = 6;

async function canvasJpeg(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (made) => {
        if (made === null) {
          reject(new Error("Canvas gave no JPEG"));
          return;
        }
        resolve(made);
      },
      "image/jpeg",
      PHOTO_JPEG_QUALITY,
    );
  });
  return new Uint8Array(await blob.arrayBuffer());
}

/** The photo as a small JPEG on white, its shape kept: any format the browser shows works. */
async function photoJpeg(url: string): Promise<Uint8Array> {
  const response = await fetch(url, { signal: AbortSignal.timeout(PHOTO_TIMEOUT_IN_MS) });
  if (!response.ok) {
    throw new Error(`Photo answered ${response.status}`);
  }
  const blob = await response.blob();
  if (blob.size > MAX_PHOTO_BYTES) {
    throw new Error(`Photo has ${blob.size} bytes`);
  }
  const image = await createImageBitmap(blob);
  const canvas = document.createElement("canvas");
  canvas.width = PHOTO_PIXELS;
  canvas.height = PHOTO_PIXELS;
  const context = canvas.getContext("2d");
  if (context === null) {
    throw new Error("Canvas has no 2D context");
  }
  const scale = Math.min(PHOTO_PIXELS / image.width, PHOTO_PIXELS / image.height);
  const width = image.width * scale;
  const height = image.height * scale;
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, PHOTO_PIXELS, PHOTO_PIXELS);
  context.drawImage(image, (PHOTO_PIXELS - width) / 2, (PHOTO_PIXELS - height) / 2, width, height);
  image.close();
  return await canvasJpeg(canvas);
}

/**
 * The product photos the browser could read, by link, ready for the PDF. A photo that does not
 * come (a site that refuses other sites, a slow link, a broken file) is left out: the list prints
 * its empty frame and the code and name still say what to take.
 */
export async function loadProductPhotos(
  urls: readonly (string | null)[],
): Promise<Map<string, Uint8Array>> {
  const unique = [...new Set(urls.filter((url) => url !== null))];
  const photos = new Map<string, Uint8Array>();
  for (let start = 0; start < unique.length; start += PHOTO_BATCH_SIZE) {
    const batch = unique.slice(start, start + PHOTO_BATCH_SIZE);
    const answers = await Promise.allSettled(batch.map(async (url) => await photoJpeg(url)));
    for (const [index, answer] of answers.entries()) {
      const url = batch[index];
      if (url === undefined) {
        continue;
      }
      // A refused photo is expected (other sites often refuse): its frame stays empty.
      if (answer.status === "fulfilled") {
        photos.set(url, answer.value);
      }
    }
  }
  return photos;
}
