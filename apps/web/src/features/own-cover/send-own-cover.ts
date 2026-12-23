import { z } from "zod";
import { postMultipart } from "@/features/support/upload";
import type { CoverFraming } from "./cover-framing";
import { MAX_OWN_COVER_BYTES, OWN_COVER_PATH, ownCoverFileSchema } from "./own-cover-key";

const BYTES_PER_MEGABYTE = 1024 * 1024;

const sentCoverSchema = z.object({ fileName: ownCoverFileSchema, src: z.string() });

/** The stored cover: the name the listing is published with, and where to show it from. */
export type SentCover = z.infer<typeof sentCoverSchema>;

/** Why the picked file cannot be sent, or null when it can. */
export function oversizeProblem(sizeInBytes: number): string | null {
  if (sizeInBytes <= MAX_OWN_COVER_BYTES) {
    return null;
  }

  const megabytes = Math.ceil(sizeInBytes / BYTES_PER_MEGABYTE);
  return `Essa foto tem ${megabytes} MB, e o limite é 10 MB. Escolha uma foto menor.`;
}

export async function sendOwnCover(
  productId: string,
  file: File,
  framing: CoverFraming,
): Promise<SentCover> {
  const form = new FormData();
  form.set("productId", productId);
  form.set("file", file);
  form.set("zoom", String(framing.zoom));
  form.set("offsetX", String(framing.offsetX));
  form.set("offsetY", String(framing.offsetY));
  const sent = sentCoverSchema.safeParse(await postMultipart(OWN_COVER_PATH, form));

  if (!sent.success) {
    throw new Error("A foto não foi guardada. Tente de novo.");
  }

  return sent.data;
}
