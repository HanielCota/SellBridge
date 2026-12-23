import { readJsonBody } from "@sellbridge/shared/http-body";
import { z } from "zod";
import { tabProfileHeaders } from "@/lib/tab-profile";

const apiErrorSchema = z.object({ error: z.string() });

const HTTP_BAD_REQUEST = 400;

/** The server read the files and said no: sending the same ones again gets the same answer. */
export class UploadRefusedError extends Error {}

/**
 * Sends a multipart form to an API route and returns the JSON body or a readable error.
 *
 * @throws {UploadRefusedError} When the server refused what was sent.
 */
export async function postMultipart(url: string, formData: FormData): Promise<unknown> {
  const response = await fetch(url, {
    method: "POST",
    body: formData,
    headers: tabProfileHeaders(),
  });
  const body = await readJsonBody(response);
  if (response.ok) {
    return body;
  }
  const parsed = apiErrorSchema.safeParse(body);
  if (parsed.success && response.status === HTTP_BAD_REQUEST) {
    throw new UploadRefusedError(parsed.data.error);
  }
  throw new Error(
    parsed.success ? parsed.data.error : "Não deu para enviar. Confira a internet e tente de novo.",
  );
}
