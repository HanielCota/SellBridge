import { getStoreSetupTargets, type DeveloperStoreSetup } from "@sellbridge/database/repositories";
import type {
  storeSetupResultStatusSchema,
  storeSetupStatusSchema,
} from "@sellbridge/shared/developer-api";
import type { z } from "zod";
import { database } from "@/lib/server/database";

type ItemStatus = z.infer<typeof storeSetupResultStatusSchema>;
type SetupStatus = z.infer<typeof storeSetupStatusSchema>;
type Target = Awaited<ReturnType<typeof getStoreSetupTargets>>[number];

function targetResult(target: Target | undefined): { status: ItemStatus; code: string | null } {
  if (!target) {
    return { status: "failed", code: "publication_removed" };
  }
  if (target.status === "error") {
    return { status: "failed", code: "publication_failed" };
  }
  if (target.publishedAt !== null || target.status === "published") {
    return { status: "completed", code: null };
  }
  if (target.status === "paused") {
    return { status: "failed", code: "publication_paused" };
  }
  return { status: "queued", code: null };
}

function aggregate(states: readonly ItemStatus[]): SetupStatus {
  if (states.includes("queued")) {
    return "queued";
  }
  if (states.every((state) => state === "completed")) {
    return "completed";
  }
  return states.some((state) => state === "completed") ? "partial" : "failed";
}

export async function readStoreSetupStatus(setup: DeveloperStoreSetup, now: Date) {
  const targets = new Map(
    (await getStoreSetupTargets(database, setup)).map((target) => [target.id, target]),
  );
  const publications = new Map(
    setup.publications?.map((publication) => [publication.productId, publication]),
  );
  const skipped = new Set(setup.skippedProductIds);
  const products = setup.plan.products.map(({ productId }) => {
    if (skipped.has(productId)) {
      return { productId, listingIds: [], status: "skipped" as const, code: "no_stock" };
    }
    const publication = publications.get(productId);
    const result = publication?.targetIds.map((id) => targetResult(targets.get(id))) ?? [];
    const failed = result.find(({ status }) => status === "failed");
    const status: ItemStatus =
      setup.approvedAt === null
        ? "awaiting_approval"
        : result.some((item) => item.status === "queued")
          ? "queued"
          : failed || result.length === 0
            ? "failed"
            : "completed";
    return {
      productId,
      listingIds: publication?.listingIds ?? [],
      status,
      code: status === "failed" ? (failed?.code ?? "publication_removed") : null,
    };
  });
  const profile = setup.plan.profile
    ? {
        status: setup.profileState ?? ("awaiting_approval" as const),
        code: setup.profileError,
      }
    : null;
  // The discount is extra: it waits for the products and never holds back the setup status.
  const promotion = setup.plan.promotion
    ? {
        status: setup.discountState ?? ("awaiting_approval" as const),
        code: setup.discountError,
      }
    : null;
  const status: SetupStatus =
    setup.approvedAt === null
      ? setup.expiresAt <= now
        ? "expired"
        : "awaiting_approval"
      : aggregate([
          ...products.map((product) => product.status).filter((state) => state !== "skipped"),
          ...(profile ? [profile.status] : []),
        ]);

  return {
    setupId: setup.id,
    status,
    expiresAt: setup.expiresAt.toISOString(),
    products,
    profile,
    promotion,
  };
}
