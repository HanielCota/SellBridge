import { createHash } from "node:crypto";
import { z } from "zod";
import {
  createStoreSetup,
  getStoreSetup,
  resolveDeveloperSupplierChoices,
} from "@sellbridge/database/repositories";
import {
  STORE_SETUP_MAX_BODY_BYTES,
  storeSetupRequestSchema,
  storeSetupResultStatusSchema,
  storeSetupStatusSchema,
  type StoreSetupPlan,
} from "@sellbridge/shared/developer-api";
import { validationError } from "@sellbridge/shared/errors";
import { dataEnvelope, noInput } from "@/features/public-api/endpoint";
import { ApiProblemError } from "@/features/public-api/problem";
import type { DeveloperCaller } from "../developer-authenticate.server";
import { database } from "@/lib/server/database";
import { environment } from "@/lib/server/environment";
import { productGridEnabled } from "@/lib/server/product-grid-switch";
import { readStoreSetupStatus } from "@/features/store-setups/store-setup-status.server";
import { defineDeveloperBodyEndpoint, defineDeveloperEndpoint } from "../developer-endpoint.server";
import { isValidStoreSetupLogo } from "./store-setup-logo.server";

const TAG = "Loja Pronta";
const APPROVAL_LIFETIME_MS = 24 * 60 * 60 * 1000;

const approvalResponse = z.object({
  setupId: z.uuid(),
  approvalUrl: z.url(),
  expiresAt: z.iso.datetime(),
  status: z.literal("awaiting_approval"),
});

const automaticResponse = z.object({
  setupId: z.uuid(),
  status: z.literal("queued"),
  products: z.array(
    z.object({
      productId: z.uuid(),
      status: z.enum(["queued", "skipped"]),
      code: z.literal("no_stock").nullable(),
    }),
  ),
});

function fingerprintOf(rawBody: string): string {
  return createHash("sha256").update(rawBody).digest("hex");
}

async function createApprovalSetup(input: {
  caller: DeveloperCaller;
  plan: StoreSetupPlan;
  idempotencyKey: string;
  rawBody: string;
  now: Date;
}) {
  const { caller, plan, idempotencyKey, rawBody, now } = input;
  const setup = await createStoreSetup(
    database,
    {
      keyId: caller.developerApiKeyId,
      idempotencyKey,
      fingerprint: fingerprintOf(rawBody),
      plan,
      expiresAt: new Date(
        Math.min(now.getTime() + APPROVAL_LIFETIME_MS, caller.expiresAt.getTime()),
      ),
    },
    async () => {
      const ids = plan.products.map(({ productId }) => productId);
      const choices = await resolveDeveloperSupplierChoices(database, plan.supplierId, ids);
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
      const logo = plan.profile?.logo;
      if (logo && !(await isValidStoreSetupLogo(logo))) {
        throw validationError("Envie um logo válido em formato PNG ou JPEG.");
      }
    },
  );
  return {
    setupId: setup.id,
    approvalUrl: new URL(`/aprovar-loja/${setup.approvalToken}`, environment.APP_URL).href,
    expiresAt: setup.expiresAt.toISOString(),
    status: "awaiting_approval" as const,
  };
}

export const createDeveloperStoreSetup = defineDeveloperBodyEndpoint({
  path: "/store-setups",
  operationId: "createStoreSetup",
  tag: TAG,
  summary: "Enviar um plano da Loja Pronta para aprovação ou publicação automática",
  description:
    'Sem `mode` (ou com `approval`): prepara cinco anúncios e a revendedora aprova no SellBridge. Com `mode: "automatic"` (escopo `store-setups:auto`): publica de 1 a 20 produtos na única loja Shopee ligada, sem página de aprovação, com os atributos preenchidos pela IA; produtos sem estoque são pulados (`skipped`, `no_stock`). Use os IDs da lista de escolhas do fornecedor.',
  scope: "store-setups:create",
  requiresIdempotencyKey: true,
  // Twenty products with full supplier descriptions plus a logo do not fit in the default 64 KB.
  maxBodyBytes: STORE_SETUP_MAX_BODY_BYTES,
  body: storeSetupRequestSchema,
  response: dataEnvelope(z.union([approvalResponse, automaticResponse])),
  handle: async ({ caller, body, idempotencyKey, rawBody, now }) => {
    if (idempotencyKey === null) {
      throw validationError("Informe Idempotency-Key.");
    }
    const { mode, ...plan } = body;
    if (mode !== "automatic") {
      return { data: await createApprovalSetup({ caller, plan, idempotencyKey, rawBody, now }) };
    }
    if (!caller.scopes.includes("store-setups:auto")) {
      throw new ApiProblemError({
        status: 403,
        code: "forbidden",
        detail: 'Esta chave não libera "store-setups:auto". Crie outra chave com esse escopo.',
      });
    }
    // Loaded on use: the listing preparation it brings is heavy for the approval path.
    const { createAutomaticStoreSetup } =
      await import("@/features/store-setups/automatic-store-setup.server");
    const { automaticSetupSteps } =
      await import("@/features/store-setups/automatic-setup-steps.server");
    const result = await createAutomaticStoreSetup(
      {
        plan,
        developerApiKeyId: caller.developerApiKeyId,
        caller,
        keyExpiresAt: caller.expiresAt,
        idempotencyKey,
        fingerprint: fingerprintOf(rawBody),
        now,
      },
      automaticSetupSteps(),
    );
    return { data: result };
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
      /** The shop discount; it never holds back the setup status. */
      promotion: resultSchema.nullable(),
    }),
  ),
  handle: async ({ caller, params, now }) => ({
    data: await readStoreSetupStatus(
      await getStoreSetup(database, caller.developerApiKeyId, params.setupId),
      now,
    ),
  }),
});
