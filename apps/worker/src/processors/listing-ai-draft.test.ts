import { randomUUID } from "node:crypto";
import { crc32, deflateSync } from "node:zlib";
import { schema } from "@sellbridge/database";
import {
  completeListingAiDraft,
  listCoverFingerprints,
  reserveListingAiDraft,
} from "@sellbridge/database/repositories";
import { coverFingerprint, type downloadPublicImage, placedUnlike } from "@sellbridge/marketplaces";
import { and, eq, inArray } from "drizzle-orm";
import { logger } from "@sellbridge/shared/logger";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { seedFrom } from "../lib/cover-scene.ts";
import {
  createTestProduct,
  createTestTenants,
  createWorkerTestEnvironment,
} from "../testing/fixtures.ts";
import {
  createListingAiDraftProcessor,
  descriptionApproachFor,
  galleryAngleFor,
  MAX_COVERS_PER_HOUR,
} from "./listing-ai-draft.ts";

const { database } = createWorkerTestEnvironment();
type PhotoDownload = ReturnType<typeof downloadPublicImage>;
const KEYS = { deepSeekApiKey: "deepseek-test-key", openAiApiKey: "openai-test-key" };
const COVER = "https://media.example.com/cover.png";
const SOURCE_DESCRIPTION = "Tênis de corrida com cabedal em tecido respirável. Tamanhos 34 a 44.";
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jK2sAAAAASUVORK5CYII=",
  "base64",
);
/** Real 2x2 photos in one colour each, so the photo comparison can read them. */
const BLACK_PHOTO = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAC0lEQVQImWNgQAYAAA4AAbGa6gYAAAAASUVORK5CYII=",
  "base64",
);
const WHITE_PHOTO = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADklEQVQImWP4DwYMEAoAU7oL9W/sIDEAAAAASUVORK5CYII=",
  "base64",
);
const GREY_PHOTO = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADklEQVQImWNoAAMGCAUAKg4GAeLeQoEAAAAASUVORK5CYII=",
  "base64",
);
/** A photo of flat grey rectangles drawn in memory, so the cover can be measured and moved. */
function drawnPhoto(
  isProduct: (column: number, row: number) => boolean,
  background: number,
): Buffer {
  const side = 96;
  const rows = Array.from({ length: side }, (_line, row) =>
    Buffer.from([
      0,
      ...Array.from({ length: side }, (_pixel, column) =>
        isProduct(column, row) ? 40 : background,
      ),
    ]),
  );
  const header = Buffer.alloc(13);
  header.writeUInt32BE(side, 0);
  header.writeUInt32BE(side, 4);
  header.set([8, 0, 0, 0, 0], 8);
  return Buffer.concat([
    PNG.subarray(0, 8),
    pngChunk("IHDR", header),
    pngChunk("IDAT", deflateSync(Buffer.concat(rows))),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function pngChunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const typeAndData = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(crc32(typeAndData));
  return Buffer.concat([length, typeAndData, checksum]);
}

/** An L-shaped product on white, as the image AI makes it. */
const PRODUCT_ON_WHITE = drawnPhoto(
  (column, row) =>
    (column > 24 && column < 42 && row > 14 && row < 80) ||
    (column >= 42 && column < 70 && row > 60 && row < 80),
  254,
);
const SUPPLIER_PHOTO = drawnPhoto((column, row) => column > 60 && row < 40, 120);
const cleanups: (() => Promise<void>)[] = [];
let tenantId = "";
let productId = "";

beforeAll(async () => {
  const tenants = await createTestTenants(database, 1);
  const product = await createTestProduct(database, {
    sku: `AI-${randomUUID().slice(0, 8)}`,
    title: "Tênis de corrida",
    stock: 5,
  });
  await database
    .update(schema.supplierProducts)
    .set({ description: SOURCE_DESCRIPTION })
    .where(eq(schema.supplierProducts.id, product.productId));
  tenantId = tenants.first;
  productId = product.productId;
  cleanups.push(product.cleanup, tenants.cleanup);
});

afterAll(async () => {
  for (const cleanup of cleanups) {
    await cleanup();
  }

  await database.$client.end();
});

async function reserve(
  kind: "photo" | "description" | "title",
  photoPosition: number,
  owner = tenantId,
) {
  const reservation = await reserveListingAiDraft(database, {
    tenantId: owner,
    supplierProductId: productId,
    kind,
    photoPosition,
    model: "test-model",
    sourceImageUrl: kind === "photo" ? COVER : null,
  });

  if (reservation.outcome !== "reserved") {
    throw new Error(`Expected a reserved attempt, got ${reservation.outcome}`);
  }

  return reservation.id;
}

async function draftRow(id: string) {
  const [row] = await database
    .select({
      status: schema.listingAiDrafts.status,
      failureReason: schema.listingAiDrafts.failureReason,
      description: schema.listingAiDrafts.description,
      image: schema.listingAiDrafts.image,
      costUsdNanos: schema.listingAiDrafts.costUsdNanos,
    })
    .from(schema.listingAiDrafts)
    .where(eq(schema.listingAiDrafts.id, id));
  return row;
}

function deepSeekAnswer(content: string) {
  return Response.json({
    choices: [{ finish_reason: "stop", message: { content } }],
    usage: { prompt_tokens: 100, completion_tokens: 50 },
  });
}

const AI_TEXT_CHUNK = "Software\0image-ai";

/** A real photo the way the image AI sends it: with a text chunk written into the file. */
function withTextChunk(png: Buffer): Buffer {
  const afterHeader = 33;
  return Buffer.concat([
    png.subarray(0, afterHeader),
    pngChunk("tEXt", Buffer.from(AI_TEXT_CHUNK, "latin1")),
    png.subarray(afterHeader),
  ]);
}

const generatedPhoto = withTextChunk(WHITE_PHOTO);
const openAiPhoto = (photo: Buffer = generatedPhoto) =>
  Response.json({
    data: [{ b64_json: photo.toString("base64") }],
    usage: {
      input_tokens: 300,
      input_tokens_details: { text_tokens: 100, image_tokens: 200 },
      output_tokens: 824,
    },
  });

describe("descriptionApproachFor", () => {
  it("gives the automatic run an approach and each paid attempt a different one", () => {
    const approaches = [0, 1, 2].map((attempt) => descriptionApproachFor(attempt));

    expect(approaches.every((approach) => approach !== undefined)).toBe(true);
    expect(new Set(approaches).size).toBe(3);
  });
});

describe("galleryAngleFor", () => {
  it("tries another angle on each new attempt of a gallery photo", () => {
    expect([1, 2, 3].map(galleryAngleFor)).toEqual(["front", "threeQuarter", "topDown"]);
  });
});

/** Answers the photo request with this photo and the product check with this verdict. */
function openAiAnswering(photo: Buffer, sameProduct: boolean) {
  return vi.fn<typeof fetch>(async (address) => {
    if (address === "https://api.openai.com/v1/images/edits") {
      return openAiPhoto(photo);
    }

    const text = JSON.stringify({ sameProduct, differences: sameProduct ? [] : ["logo missing"] });
    return Response.json({
      status: "completed",
      output: [{ type: "message", content: [{ type: "output_text", text }] }],
      usage: { input_tokens: 3_000, output_tokens: 100 },
    });
  });
}

const PHOTO_COST = 26_820_000;
const CHECK_COST = 3_500_000;

/** Answers the photo request, but refuses the product check with this HTTP status. */
function openAiRefusingTheCheck(status: number) {
  return vi.fn<typeof fetch>(async (address) => {
    if (address === "https://api.openai.com/v1/images/edits") {
      return openAiPhoto(PRODUCT_ON_WHITE);
    }

    return Response.json({ error: { code: "refused", type: "test" } }, { status });
  });
}

function supplierPhotoDownload(photo: Buffer = SUPPLIER_PHOTO) {
  return vi.fn<PhotoDownload>(async () => ({
    status: 200,
    contentType: "image/png",
    bytes: new Uint8Array(photo),
  }));
}

describe("createListingAiDraftProcessor", () => {
  it("saves the new cover made from the supplier photo", async () => {
    const id = await reserve("photo", 0);
    const fetchImplementation = openAiAnswering(withTextChunk(PRODUCT_ON_WHITE), true);
    const downloadImage = supplierPhotoDownload();
    const process = createListingAiDraftProcessor({
      database,
      keys: KEYS,
      fetchImplementation,
      downloadImage,
    });

    const outcome = await process({ data: { draftId: id }, attemptsMade: 0, maxAttempts: 1 });

    expect(outcome).toBe("ready");
    expect(downloadImage).toHaveBeenCalledWith(new URL(COVER));
    const row = await draftRow(id);
    expect(row).toMatchObject({ status: "ready", costUsdNanos: PHOTO_COST + CHECK_COST });
    expect(row?.image?.subarray(0, 8)).toEqual(PNG.subarray(0, 8));
    expect(row?.image?.includes(Buffer.from(AI_TEXT_CHUNK, "latin1"))).toBe(false);
  });

  it("gives another reseller of the product a cover unlike the first one", async () => {
    const secondTenants = await createTestTenants(database, 1);
    cleanups.unshift(secondTenants.cleanup);
    const id = await reserve("photo", 0, secondTenants.first);
    const process = createListingAiDraftProcessor({
      database,
      keys: KEYS,
      fetchImplementation: openAiAnswering(PRODUCT_ON_WHITE, true),
      downloadImage: supplierPhotoDownload(),
    });

    await process({ data: { draftId: id }, attemptsMade: 0, maxAttempts: 1 });

    const fingerprints = await listCoverFingerprints(database, productId);
    expect(fingerprints).toHaveLength(2);
    expect(new Set(fingerprints).size).toBe(2);
  });

  it("stays unlike a cover another reseller got while this one was being made", async () => {
    const reseller = await createTestTenants(database, 1);
    const other = await createTestTenants(database, 1);
    cleanups.unshift(reseller.cleanup, other.cleanup);
    const id = await reserve("photo", 0, reseller.first);
    const otherId = await reserve("photo", 0, other.first);
    const known = [
      await coverFingerprint(SUPPLIER_PHOTO),
      ...(await listCoverFingerprints(database, productId)),
    ];
    const { image, fingerprint } = await placedUnlike(PRODUCT_ON_WHITE, known, seedFrom(id));
    const answer = openAiAnswering(PRODUCT_ON_WHITE, true);
    const process = createListingAiDraftProcessor({
      database,
      keys: KEYS,
      fetchImplementation: async (address, request) => {
        await completeListingAiDraft(database, otherId, {
          image,
          imageMimeType: "image/png",
          coverFingerprint: fingerprint,
        });
        return answer(address, request);
      },
      downloadImage: supplierPhotoDownload(),
    });

    await process({ data: { draftId: id }, attemptsMade: 0, maxAttempts: 1 });

    const fingerprints = await listCoverFingerprints(database, productId);
    expect(fingerprints.filter((saved) => saved === fingerprint)).toHaveLength(1);
  });

  it("never saves a cover whose product changed and keeps what the three tries cost", async () => {
    const id = await reserve("photo", 0);
    const process = createListingAiDraftProcessor({
      database,
      keys: KEYS,
      fetchImplementation: openAiAnswering(PRODUCT_ON_WHITE, false),
      downloadImage: supplierPhotoDownload(),
    });

    const outcome = await process({ data: { draftId: id }, attemptsMade: 0, maxAttempts: 1 });

    expect(outcome).toBe("failed");
    expect(await draftRow(id)).toMatchObject({
      failureReason: "generation_failed",
      image: null,
      costUsdNanos: 3 * (PHOTO_COST + CHECK_COST),
    });
  });

  it("still makes the cover when the supplier photo cannot be measured", async () => {
    const id = await reserve("photo", 0);
    const process = createListingAiDraftProcessor({
      database,
      keys: KEYS,
      fetchImplementation: openAiAnswering(PRODUCT_ON_WHITE, true),
      // Only the header: the size is readable, the pixels are not.
      downloadImage: supplierPhotoDownload(SUPPLIER_PHOTO.subarray(0, 33)),
    });

    const outcome = await process({ data: { draftId: id }, attemptsMade: 0, maxAttempts: 1 });

    expect(outcome).toBe("ready");
  });

  it.each([
    { status: 403, failureReason: "not_configured", isReported: true },
    { status: 404, failureReason: "generation_failed", isReported: true },
    { status: 503, failureReason: "generation_failed", isReported: true },
    { status: 429, failureReason: "rate_limited", isReported: false },
  ])(
    "accepts no cover when the product check answers $status, keeps its cost and tells the team",
    async ({ status, failureReason, isReported }) => {
      const id = await reserve("photo", 0);
      const fetchImplementation = openAiRefusingTheCheck(status);
      const errorLog = vi.spyOn(logger, "error");
      const process = createListingAiDraftProcessor({
        database,
        keys: KEYS,
        fetchImplementation,
        downloadImage: supplierPhotoDownload(),
      });

      try {
        await process({ data: { draftId: id }, attemptsMade: 0, maxAttempts: 1 });

        expect(await draftRow(id)).toMatchObject({
          failureReason,
          image: null,
          costUsdNanos: PHOTO_COST,
        });
        expect(fetchImplementation).toHaveBeenCalledTimes(2);
        const reported = errorLog.mock.calls.filter(
          ([event]) => event === "listing_ai.cover_check_unavailable",
        );
        expect(reported).toHaveLength(isReported ? 1 : 0);
      } finally {
        errorLog.mockRestore();
      }
    },
  );

  it("makes no cover, and pays nothing, past the hourly limit", async () => {
    const paid = await database
      .insert(schema.listingAiDrafts)
      .values(
        Array.from({ length: MAX_COVERS_PER_HOUR }, () => ({
          tenantId,
          supplierProductId: productId,
          kind: "photo" as const,
          photoPosition: 0,
          attempt: 0,
          status: "failed" as const,
          model: "test-model",
          costUsdNanos: 1,
        })),
      )
      .returning({ id: schema.listingAiDrafts.id });
    const id = await reserve("photo", 0);
    const fetchImplementation = openAiAnswering(PRODUCT_ON_WHITE, true);
    const process = createListingAiDraftProcessor({
      database,
      keys: KEYS,
      fetchImplementation,
      downloadImage: supplierPhotoDownload(),
    });

    try {
      await process({ data: { draftId: id }, attemptsMade: 0, maxAttempts: 1 });

      expect(fetchImplementation).not.toHaveBeenCalled();
      expect(await draftRow(id)).toMatchObject({ failureReason: "rate_limited" });
    } finally {
      await database.delete(schema.listingAiDrafts).where(
        inArray(
          schema.listingAiDrafts.id,
          paid.map((row) => row.id),
        ),
      );
    }
  });

  it("keeps what the AI photo cost when its metadata cannot be removed", async () => {
    const id = await reserve("photo", 6);
    const headerWithoutPixels = WHITE_PHOTO.subarray(0, 33);
    const fetchImplementation = vi.fn<typeof fetch>(async () => openAiPhoto(headerWithoutPixels));
    const downloadImage = vi.fn<PhotoDownload>(async () => ({
      status: 200,
      contentType: "image/png",
      bytes: new Uint8Array(PNG),
    }));
    const process = createListingAiDraftProcessor({
      database,
      keys: KEYS,
      fetchImplementation,
      downloadImage,
    });

    const outcome = await process({ data: { draftId: id }, attemptsMade: 0, maxAttempts: 1 });

    expect(outcome).toBe("failed");
    expect(await draftRow(id)).toMatchObject({
      status: "failed",
      failureReason: "generation_failed",
      image: null,
      costUsdNanos: 26_820_000,
    });
  });

  it("makes a gallery photo again inside the same attempt when it repeats an earlier ai try", async () => {
    const earlier = await reserve("photo", 5);
    await completeListingAiDraft(database, earlier, {
      image: GREY_PHOTO,
      imageMimeType: "image/png",
    });
    const id = await reserve("photo", 5);
    const answers = [openAiPhoto(GREY_PHOTO), openAiPhoto(WHITE_PHOTO)];
    const fetchImplementation = vi.fn<typeof fetch>(
      async () => answers.shift() ?? Response.error(),
    );
    const downloadImage = vi.fn<PhotoDownload>(async () => ({
      status: 200,
      contentType: "image/png",
      bytes: new Uint8Array(BLACK_PHOTO),
    }));
    const process = createListingAiDraftProcessor({
      database,
      keys: KEYS,
      fetchImplementation,
      downloadImage,
    });

    const outcome = await process({ data: { draftId: id }, attemptsMade: 0, maxAttempts: 1 });

    expect(outcome).toBe("ready");
    expect(fetchImplementation).toHaveBeenCalledTimes(2);
    expect(await draftRow(id)).toMatchObject({ status: "ready", image: WHITE_PHOTO });
    const attempts = await database
      .select({ attempt: schema.listingAiDrafts.attempt })
      .from(schema.listingAiDrafts)
      .where(
        and(
          eq(schema.listingAiDrafts.supplierProductId, productId),
          eq(schema.listingAiDrafts.photoPosition, 5),
        ),
      );
    expect(attempts.map(({ attempt }) => attempt).toSorted((left, right) => left - right)).toEqual([
      1, 2,
    ]);
  });

  it("tells the reseller when the supplier photo cannot be downloaded, without paying the AI", async () => {
    const id = await reserve("photo", 1);
    const fetchImplementation = vi.fn<typeof fetch>(async () => openAiPhoto());
    const downloadImage = vi.fn<PhotoDownload>(async () => ({
      status: 403,
      contentType: "text/html",
      bytes: new Uint8Array(),
    }));
    const process = createListingAiDraftProcessor({
      database,
      keys: KEYS,
      fetchImplementation,
      downloadImage,
    });

    const outcome = await process({ data: { draftId: id }, attemptsMade: 0, maxAttempts: 1 });

    expect(outcome).toBe("failed");
    expect(fetchImplementation).not.toHaveBeenCalled();
    expect(await draftRow(id)).toMatchObject({
      status: "failed",
      failureReason: "source_unavailable",
    });
  });

  it("fails as not configured when the provider keys are missing", async () => {
    const id = await reserve("photo", 2);
    const process = createListingAiDraftProcessor({ database, keys: null });

    await process({ data: { draftId: id }, attemptsMade: 0, maxAttempts: 1 });

    expect(await draftRow(id)).toMatchObject({ status: "failed", failureReason: "not_configured" });
  });

  it("refuses a description with claims the supplier did not make and keeps what it cost", async () => {
    const id = await reserve("description", 0);
    const answers = [
      deepSeekAnswer(
        `Tênis de corrida nos tamanhos 34 a 44, em tecido respirável. Indicado para uso esportivo.`,
      ),
      deepSeekAnswer(JSON.stringify({ unsupportedClaims: ["Indicado para uso esportivo"] })),
    ];
    const fetchImplementation = vi.fn<typeof fetch>(
      async () => answers.shift() ?? Response.error(),
    );
    const process = createListingAiDraftProcessor({ database, keys: KEYS, fetchImplementation });

    await process({ data: { draftId: id }, attemptsMade: 0, maxAttempts: 1 });

    expect(await draftRow(id)).toMatchObject({
      status: "failed",
      failureReason: "unsupported_claims",
      description: null,
      costUsdNanos: 180_000,
    });
  });

  it("tells the team in Problemas and the reseller when the AI credit ran out", async () => {
    const id = await reserve("photo", 3);
    const fetchImplementation = vi.fn<typeof fetch>(async () =>
      Response.json({ error: { code: "insufficient_quota" } }, { status: 429 }),
    );
    const downloadImage = vi.fn<PhotoDownload>(async () => ({
      status: 200,
      contentType: "image/png",
      bytes: new Uint8Array(PNG),
    }));
    const errorLog = vi.spyOn(logger, "error");
    const process = createListingAiDraftProcessor({
      database,
      keys: KEYS,
      fetchImplementation,
      downloadImage,
    });

    try {
      await process({ data: { draftId: id }, attemptsMade: 0, maxAttempts: 1 });

      expect(await draftRow(id)).toMatchObject({
        status: "failed",
        failureReason: "out_of_credit",
      });
      expect(errorLog).toHaveBeenCalledWith(
        "listing_ai.provider_out_of_credit",
        expect.objectContaining({ draftId: id, provider: "OpenAI" }),
      );
    } finally {
      errorLog.mockRestore();
    }
  });

  it("records the credit code OpenAI answers today as a credit that ran out", async () => {
    const id = await reserve("photo", 3);
    const fetchImplementation = vi.fn<typeof fetch>(async () =>
      Response.json(
        { error: { code: "credit_balance_exhausted", type: "insufficient_quota" } },
        { status: 429 },
      ),
    );
    const downloadImage = vi.fn<PhotoDownload>(async () => ({
      status: 200,
      contentType: "image/png",
      bytes: new Uint8Array(PNG),
    }));
    const errorLog = vi.spyOn(logger, "error");
    const process = createListingAiDraftProcessor({
      database,
      keys: KEYS,
      fetchImplementation,
      downloadImage,
    });

    try {
      await process({ data: { draftId: id }, attemptsMade: 0, maxAttempts: 1 });

      expect(await draftRow(id)).toMatchObject({
        status: "failed",
        failureReason: "out_of_credit",
      });
      expect(errorLog).toHaveBeenCalledWith(
        "listing_ai.provider_out_of_credit",
        expect.objectContaining({ draftId: id, providerCode: "credit_balance_exhausted" }),
      );
    } finally {
      errorLog.mockRestore();
    }
  });

  it("keeps a rate limit apart from a credit that ran out", async () => {
    const id = await reserve("photo", 3);
    const fetchImplementation = vi.fn<typeof fetch>(async () =>
      Response.json({ error: { type: "rate_limit_error" } }, { status: 429 }),
    );
    const downloadImage = vi.fn<PhotoDownload>(async () => ({
      status: 200,
      contentType: "image/png",
      bytes: new Uint8Array(PNG),
    }));
    const warnLog = vi.spyOn(logger, "warn");
    const process = createListingAiDraftProcessor({
      database,
      keys: KEYS,
      fetchImplementation,
      downloadImage,
    });

    try {
      await process({ data: { draftId: id }, attemptsMade: 0, maxAttempts: 1 });

      expect(await draftRow(id)).toMatchObject({ status: "failed", failureReason: "rate_limited" });
      expect(warnLog).toHaveBeenCalledWith(
        "listing_ai.provider_rate_limited",
        expect.objectContaining({ draftId: id, status: 429, providerType: "rate_limit_error" }),
      );
    } finally {
      warnLog.mockRestore();
    }
  });

  it("keeps the first title's usage when the correction hits a rate limit", async () => {
    const id = await reserve("title", 0);
    const fetchImplementation = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(deepSeekAnswer("Tênis de corrida"))
      .mockResolvedValueOnce(
        Response.json({ error: { type: "rate_limit_error" } }, { status: 429 }),
      );
    const process = createListingAiDraftProcessor({ database, keys: KEYS, fetchImplementation });

    await process({ data: { draftId: id }, attemptsMade: 0, maxAttempts: 1 });

    expect(fetchImplementation).toHaveBeenCalledTimes(2);
    expect(await draftRow(id)).toMatchObject({
      status: "failed",
      failureReason: "rate_limited",
      costUsdNanos: 90_000,
    });
  });

  it("tells the team in Problemas when the AI keys are missing", async () => {
    const id = await reserve("description", 1);
    const errorLog = vi.spyOn(logger, "error");
    const process = createListingAiDraftProcessor({ database, keys: null });

    try {
      await process({ data: { draftId: id }, attemptsMade: 0, maxAttempts: 1 });

      expect(await draftRow(id)).toMatchObject({
        status: "failed",
        failureReason: "not_configured",
      });
      expect(errorLog).toHaveBeenCalledWith(
        "listing_ai.provider_not_configured",
        expect.objectContaining({ draftId: id }),
      );
    } finally {
      errorLog.mockRestore();
    }
  });

  it("does nothing for an attempt that is no longer pending", async () => {
    const id = await reserve("description", 1);
    const process = createListingAiDraftProcessor({ database, keys: null });
    await process({ data: { draftId: id }, attemptsMade: 0, maxAttempts: 1 });

    const again = await process({ data: { draftId: id }, attemptsMade: 0, maxAttempts: 1 });

    expect(again).toBe("gone");
  });
});
