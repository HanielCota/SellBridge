import { createHash } from "node:crypto";
import sharp from "sharp";
import { z } from "zod";
import {
  createStoreSetup,
  getStoreSetup,
  resolveDeveloperSupplierChoices,
} from "@sellbridge/database/repositories";
import {
  storeSetupPlanSchema,
  storeSetupResultStatusSchema,
  storeSetupStatusSchema,
} from "@sellbridge/shared/developer-api";
import { validationError } from "@sellbridge/shared/errors";
import { dataEnvelope, noInput } from "@/features/public-api/endpoint";
import { database } from "@/lib/server/database";
import { environment } from "@/lib/server/environment";
import { productGridEnabled } from "@/lib/server/product-grid-switch";
import { readStoreSetupStatus } from "@/features/store-setups/store-setup-status.server";
import { defineDeveloperBodyEndpoint, defineDeveloperEndpoint } from "../developer-endpoint.server";

const TAG = "Loja Pronta";
const APPROVAL_LIFETIME_MS = 24 * 60 * 60 * 1000;

export const createDeveloperStoreSetup = defineDeveloperBodyEndpoint({
  path: "/store-setups",
  operationId: "createStoreSetup",
  tag: TAG,
  summary: "Enviar um plano da Loja Pronta para aprovação",
  description:
    "Prepara cinco anúncios para uma loja Shopee. A revendedora escolhe a loja e aprova a publicação no SellBridge. Use os IDs da lista de escolhas do fornecedor.",
  scope: "store-setups:create",
  requiresIdempotencyKey: true,
  body: storeSetupPlanSchema,
  response: dataEnvelope(
    z.object({
      setupId: z.uuid(),
      approvalUrl: z.url(),
      expiresAt: z.iso.datetime(),
      status: z.literal("awaiting_approval"),
    }),
  ),
  handle: async ({ caller, body, idempotencyKey, rawBody, now }) => {
    if (idempotencyKey === null) {
      throw validationError("Informe Idempotency-Key.");
    }
    const setup = await createStoreSetup(
      database,
      {
        keyId: caller.developerApiKeyId,
        idempotencyKey,
        fingerprint: createHash("sha256").update(rawBody).digest("hex"),
        plan: body,
        expiresAt: new Date(
          Math.min(now.getTime() + APPROVAL_LIFETIME_MS, caller.expiresAt.getTime()),
        ),
      },
      async () => {
        const ids = body.products.map(({ productId }) => productId);
        const choices = await resolveDeveloperSupplierChoices(database, body.supplierId, ids);
        if (
          choices.length !== ids.length ||
          choices.some(
            ({ requestedId, product }) =>
              requestedId !== product.id || (product.hasVariations && !productGridEnabled()),
          )
        ) {
          throw validationError(
            "Selecione os cinco produtos na lista atual de escolhas do fornecedor.",
          );
        }
        const logo = body.profile?.logo;
        if (logo) {
          const expected = logo.mime === "image/png" ? "png" : "jpeg";
          const image = sharp(Buffer.from(logo.base64, "base64"), { limitInputPixels: 4_194_304 });
          const valid = await image.metadata().then(
            ({ format, width, height }) => format === expected && width * height <= 4_194_304,
            () => false,
          );
          if (!valid) {
            throw validationError("Envie um logo válido em formato PNG ou JPEG.");
          }
        }
      },
    );
    return {
      data: {
        setupId: setup.id,
        approvalUrl: new URL(`/aprovar-loja/${setup.approvalToken}`, environment.APP_URL).href,
        expiresAt: setup.expiresAt.toISOString(),
        status: "awaiting_approval" as const,
      },
    };
  },
});

const resultSchema = z.object({
  status: storeSetupResultStatusSchema,
  code: z.string().nullable(),
});

export const getDeveloperStoreSetup = defineDeveloperEndpoint({
  path: "/store-setups/{setupId}",
  operationId: "getStoreSetup",
  tag: TAG,
  summary: "Acompanhar a publicação da Loja Pronta",
  scope: "store-setups:read",
  params: z.object({ setupId: z.uuid() }),
  query: noInput,
  response: dataEnvelope(
    z.object({
      setupId: z.uuid(),
      status: storeSetupStatusSchema,
      expiresAt: z.iso.datetime(),
      products: z.array(
        resultSchema.extend({ productId: z.uuid(), listingIds: z.array(z.uuid()) }),
      ),
      profile: resultSchema.nullable(),
    }),
  ),
  handle: async ({ caller, params, now }) => ({
    data: await readStoreSetupStatus(
      await getStoreSetup(database, caller.developerApiKeyId, params.setupId),
      now,
    ),
  }),
});
