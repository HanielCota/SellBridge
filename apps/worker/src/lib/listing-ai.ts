import { createHash } from "node:crypto";
import type { Database } from "@sellbridge/database";
import {
  findListingAiGenerations,
  reserveListingAiGeneration,
  saveListingAiGeneration,
  type ListingAiGenerationResult,
  type TargetForPublishing,
} from "@sellbridge/database/repositories";
import {
  downloadPublicImage,
  resolveHostWithDns,
  type PublishProductInput,
} from "@sellbridge/marketplaces";
import { logger } from "@sellbridge/shared/logger";
import { hostnameWithoutBrackets, isNonPublicAddress } from "@sellbridge/shared/network-address";
import {
  catalogPhoto,
  createListingAiProvider,
  DESCRIPTION_MODEL,
  IMAGE_MODEL,
  type ListingAiProviderKeys,
  type ListingAiUsage,
} from "./listing-ai-provider.ts";

const DESCRIPTION_APPROACHES = [
  "Start with the product's main function and organize the supporting details by topic.",
  "Start with what the customer receives and explain the product's details in short paragraphs.",
  "Lead with the most specific verified feature and group related specifications together.",
  "Start with a concise product overview and put detailed specifications at the end.",
] as const;
const BACKDROPS = [
  "warm ivory",
  "neutral pale gray",
  "matte cream",
  "desaturated sage",
  "pale taupe",
  "cool off-white",
  "light stone",
  "warm beige",
  "very light blue-gray",
] as const;
const COMPOSITIONS = [
  "Use a seamless studio sweep and even diffused lighting.",
  "Use a matte studio surface and a soft shadow. Place the item slightly lower in the frame.",
  "Use a minimalist solid studio background with extra negative space around the item.",
] as const;
const downloadReference = downloadPublicImage(resolveHostWithDns);

type PublicationStore = Pick<TargetForPublishing["store"], "id" | "marketplace" | "shopName">;
type ListingContent = Pick<PublishProductInput, "description" | "imageUrls">;
type Scope = {
  storeId: string;
  storeName: string;
  marketplace: PublicationStore["marketplace"];
  publicationId: string;
  sourceHash: string;
};
type PublicationGeneration = {
  database: Database;
  scope: Scope;
  provider: ReturnType<typeof createListingAiProvider>;
  byStep: ReadonlyMap<number, Awaited<ReturnType<typeof findListingAiGenerations>>[number]>;
  shopStyle: number;
};

async function loadReference(source: string, scope: Scope) {
  const url = URL.parse(source);

  if (
    url?.protocol !== "https:" ||
    url.username !== "" ||
    url.password !== "" ||
    isNonPublicAddress(hostnameWithoutBrackets(url.hostname))
  ) {
    return null;
  }

  try {
    const response = await downloadReference(url);
    return response.status === 200 ? catalogPhoto(response.bytes) : null;
  } catch {
    logger.warn("listing_ai.reference_unavailable", { publicationId: scope.publicationId });
    return null;
  }
}

async function generateStep<Value extends ListingAiGenerationResult>(
  database: Database,
  request: Scope & { step: number; model: string },
  generate: () => Promise<{ value: Value | null; usage: ListingAiUsage | null }>,
) {
  const id = await reserveListingAiGeneration(database, request);

  if (id === undefined) {
    return null;
  }

  let result: Awaited<ReturnType<typeof generate>>;

  try {
    result = await generate();
  } catch {
    const { storeId, publicationId, step, model } = request;
    logger.warn("listing_ai.generation_failed", {
      storeId,
      publicationId,
      step,
      model,
    });
    return null;
  }

  if (result.usage !== null || result.value !== null) {
    await saveListingAiGeneration(database, id, { ...result.usage, ...result.value });
  }

  return result.value === null ? null : { id, value: result.value };
}

async function personalizedDescription(generation: PublicationGeneration, original: string) {
  const { database, scope, provider, byStep, shopStyle } = generation;
  const source = original.trim();
  const cached = byStep.get(0);
  const approach = DESCRIPTION_APPROACHES[shopStyle % DESCRIPTION_APPROACHES.length];

  if (source === "" || cached !== undefined || approach === undefined) {
    return cached?.description ?? original;
  }

  const generated = await generateStep(
    database,
    { ...scope, step: 0, model: DESCRIPTION_MODEL },
    async () => {
      const { value, usage } = await provider.description(source, approach);
      return { value: value === null ? null : { description: value }, usage };
    },
  );
  return generated?.value.description ?? original;
}

async function personalizedGallery(
  generation: PublicationGeneration,
  original: readonly string[],
  appUrl: string,
) {
  const { database, scope, provider, byStep, shopStyle } = generation;
  const [cover, ...otherImages] = original;

  if (cover === undefined) {
    return original;
  }

  const needsReference = COMPOSITIONS.some((_, index) => !byStep.has(index + 1));
  const reference = needsReference ? await loadReference(cover, scope) : null;
  const images = new Map<string, string>();

  for (const [index, composition] of COMPOSITIONS.entries()) {
    const step = index + 1;
    const prior = byStep.get(step);

    if (prior !== undefined) {
      if (prior.imageDigest === null || images.has(prior.imageDigest)) {
        return original;
      }

      images.set(prior.imageDigest, prior.id);
      continue;
    }

    if (reference === null) {
      return original;
    }

    const backdrop = BACKDROPS[(shopStyle + step) % BACKDROPS.length];
    const scene = `Use a ${backdrop} backdrop. ${composition}`;
    const generated = await generateStep(database, { ...scope, step, model: IMAGE_MODEL }, () =>
      provider.image(reference, scene),
    );

    if (generated === null) {
      return original;
    }

    const digest = createHash("md5").update(generated.value.image).digest("hex");

    if (images.has(digest)) {
      return original;
    }

    images.set(digest, generated.id);
  }

  const additional = Array.from(images.values(), (id) =>
    new URL(`/api/publicacao/imagens/${id}`, appUrl).toString(),
  );
  return [...new Set([cover, ...additional, ...otherImages])];
}

export function createListingAiPersonalizer(config: {
  database: Database;
  appUrl: string;
  keys: ListingAiProviderKeys;
  storeIds?: readonly string[] | undefined;
}) {
  const { database, appUrl } = config;
  const provider = createListingAiProvider(config.keys);
  const storeIds = config.storeIds === undefined ? null : new Set(config.storeIds);

  return async (store: PublicationStore, publicationId: string, input: ListingContent) => {
    if (storeIds !== null && !storeIds.has(store.id)) {
      return input;
    }

    const source = input.description.trim();
    const [cover] = input.imageUrls;

    if (source === "" && cover === undefined) {
      return input;
    }

    const scope = {
      storeId: store.id,
      storeName: store.shopName,
      marketplace: store.marketplace,
      publicationId,
      sourceHash: createHash("sha256")
        .update(JSON.stringify([DESCRIPTION_MODEL, IMAGE_MODEL, source, cover]))
        .digest("hex"),
    };
    const cached = await findListingAiGenerations(database, scope);
    const byStep = new Map(cached.map((row) => [row.step, row]));
    const shopStyle = createHash("sha256").update(store.id).digest().readUInt32BE();
    const generation = { database, scope, provider, byStep, shopStyle };
    const description = await personalizedDescription(generation, input.description);
    const imageUrls = await personalizedGallery(generation, input.imageUrls, appUrl);
    return { description, imageUrls };
  };
}

export type ListingAiPersonalizer = ReturnType<typeof createListingAiPersonalizer>;
