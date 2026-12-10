import { validationError } from "@sellbridge/shared/errors";
import { z } from "zod";
import type { LabelMarketplace } from "./forward-steps";
import { LABEL_ATTEMPT_FIELD, LABEL_RENEW_FIELD } from "./label-request-fields";

/**
 * Sent by the "Mande ao fornecedor" window when it fetches the marketplace label to read the
 * address: the label route then answers what stops the label as JSON instead of a page.
 */
export const LABEL_READER_HEADER = "x-label-reader";

const readerAnswerSchema = z.discriminatedUnion("kind", [
  // Shopee asks where to pick the parcel up: that confirmation is a page of its own.
  z.object({ kind: z.literal("pickup"), message: z.string() }),
  z.object({ kind: z.literal("refused"), message: z.string() }),
  // The marketplace is still preparing the label: the window asks again by itself.
  z.object({ kind: z.literal("waiting") }),
]);
export type LabelReaderAnswer = z.infer<typeof readerAnswerSchema>;

export function isLabelReaderRequest(request: Request): boolean {
  return request.headers.get(LABEL_READER_HEADER) === "1";
}

export function labelReaderResponse(answer: LabelReaderAnswer, status: number): Response {
  return Response.json(answer, {
    status,
    headers: { "cache-control": "no-store", "referrer-policy": "no-referrer" },
  });
}

export type FetchedLabel =
  { kind: "file"; file: File } | { kind: "pickup"; message: string } | { kind: "waiting" };

const UNREADABLE_ANSWER = "Não conseguimos buscar a etiqueta agora. Tente de novo em instantes.";

/** Which check of a label this is, and whether it asks Shopee for a new label document. */
export interface LabelCheck {
  readonly attempt: number;
  readonly renew: boolean;
}

const FIRST_CHECK: LabelCheck = { attempt: 1, renew: false };

/**
 * Shopee labels are generated with a POST (the route may arrange the shipment); the others are
 * read with a GET, as the order page's own buttons do.
 */
export function labelRequestInit(
  marketplace: LabelMarketplace,
  check: LabelCheck = FIRST_CHECK,
): RequestInit {
  const headers = { [LABEL_READER_HEADER]: "1" };
  if (marketplace !== "shopee") {
    return { method: "GET", headers };
  }
  const body = new URLSearchParams({
    solicitar: "revenda",
    [LABEL_ATTEMPT_FIELD]: String(check.attempt),
  });
  if (check.renew) {
    body.set(LABEL_RENEW_FIELD, "1");
  }
  return { method: "POST", headers, body };
}

/**
 * The order's marketplace label as a file the label reader takes, the pickup confirmation
 * Shopee wants first, or word that the marketplace is still preparing it.
 *
 * @throws {AppError} With the marketplace's reason when the label cannot be issued.
 */
export async function fetchMarketplaceLabel(
  url: string,
  marketplace: LabelMarketplace,
  check: LabelCheck = FIRST_CHECK,
): Promise<FetchedLabel> {
  const response = await fetch(url, labelRequestInit(marketplace, check));
  const type = response.headers.get("content-type") ?? "";
  if (response.ok && type.startsWith("application/pdf")) {
    const blob = await response.blob();
    return { kind: "file", file: new File([blob], "etiqueta.pdf", { type: "application/pdf" }) };
  }
  if (type.startsWith("application/json")) {
    return readerAnswer(await response.json());
  }
  throw validationError(UNREADABLE_ANSWER);
}

function readerAnswer(body: unknown): FetchedLabel {
  const parsed = readerAnswerSchema.safeParse(body);
  if (!parsed.success) {
    throw validationError(UNREADABLE_ANSWER);
  }
  if (parsed.data.kind === "pickup") {
    return { kind: "pickup", message: parsed.data.message };
  }
  if (parsed.data.kind === "waiting") {
    return { kind: "waiting" };
  }
  throw validationError(parsed.data.message);
}
