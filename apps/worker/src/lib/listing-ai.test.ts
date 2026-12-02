import { randomUUID } from "node:crypto";
import { schema } from "@sellbridge/database";
import { findListingAiImage, listingAiCostsByStore } from "@sellbridge/database/repositories";
import { eq, inArray } from "drizzle-orm";
import { afterAll, expect, it, vi } from "vitest";
import { createWorkerTestEnvironment } from "../testing/fixtures.ts";
import { createListingAiPersonalizer } from "./listing-ai.ts";

const { png } = vi.hoisted(() => ({
  png: Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jK2sAAAAASUVORK5CYII=",
    "base64",
  ),
}));

vi.mock("@sellbridge/marketplaces", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@sellbridge/marketplaces")>()),
  downloadPublicImage: () => async () => ({ status: 200, bytes: png }),
}));

const { database } = createWorkerTestEnvironment();
afterAll(() => database.$client.end());

function expectDescriptionRequest(call: Parameters<typeof fetch> | undefined, source: string) {
  expect(call?.[0]).toBe("https://api.deepseek.com/chat/completions");
  const init = call?.[1];
  expect(new Headers(init?.headers).get("authorization")).toBe("Bearer deepseek-test-key");
  const body: unknown = JSON.parse(typeof init?.body === "string" ? init.body : "");
  expect(body).toMatchObject({
    model: "deepseek-flash",
    thinking: { type: "disabled" },
    messages: [
      { role: "system", content: expect.stringContaining("Brazilian Portuguese") },
      { role: "user", content: JSON.stringify({ supplierDescription: source }) },
    ],
  });
}

async function expectImageRequest(call: Parameters<typeof fetch> | undefined) {
  expect(call?.[0]).toBe("https://api.openai.com/v1/images/edits");
  const init = call?.[1];
  expect(new Headers(init?.headers).get("authorization")).toBe("Bearer openai-test-key");
  const form = init?.body;

  if (!(form instanceof FormData)) {
    throw new Error("Image upload must use multipart form data");
  }

  expect(form.get("model")).toBe("gpt-image-2.6-flare");
  expect(form.get("size")).toBe("1024x1024");
  expect(form.get("quality")).toBe("medium");
  expect(form.get("output_format")).toBe("png");
  const reference = form.get("image");

  if (!(reference instanceof File)) {
    throw new Error("The supplier photo is missing from the edit request");
  }

  expect(reference.type).toBe("image/png");
  expect(Buffer.from(await reference.arrayBuffer())).toEqual(png);
}

function isClaimCheck(init: RequestInit | undefined) {
  return typeof init?.body === "string" && init.body.includes('"response_format"');
}

it("routes text and images to their providers and reuses the measured results on replay", async () => {
  const store = { id: randomUUID(), marketplace: "shopee", shopName: "Pilot shop" } as const;
  const otherStore = { ...store, id: randomUUID(), shopName: "Second shop" };
  const publicationId = randomUUID();
  const cover = "https://media.example.com/cover.png";
  const original = { description: "Camiseta de algodão com 2 bolsos.", imageUrls: [cover] };
  let imageNumber = 0;
  const provider = vi.fn<typeof fetch>(async (url, init) => {
    if (url === "https://api.deepseek.com/chat/completions" && isClaimCheck(init)) {
      return Response.json({
        choices: [{ finish_reason: "stop", message: { content: '{"unsupportedClaims":[]}' } }],
        usage: { prompt_tokens: 200, completion_tokens: 110, prompt_cache_hit_tokens: 50 },
      });
    }

    if (url === "https://api.deepseek.com/chat/completions") {
      const pockets = imageNumber === 0 ? 2 : 3;
      return Response.json({
        choices: [
          {
            finish_reason: "stop",
            message: { content: `Com ${pockets} bolsos, a camiseta é feita de algodão.` },
          },
        ],
        usage: { prompt_tokens: 200, completion_tokens: 110, prompt_cache_hit_tokens: 50 },
      });
    }

    const data = Buffer.concat([png, Buffer.from([++imageNumber])]).toString("base64");
    return Response.json({
      data: [{ b64_json: data }],
      usage:
        imageNumber === 6
          ? undefined
          : {
              input_tokens: 300,
              input_tokens_details: { text_tokens: 100, image_tokens: 200 },
              output_tokens: 824,
            },
    });
  });
  vi.stubGlobal("fetch", provider);

  try {
    const personalize = createListingAiPersonalizer({
      database,
      appUrl: "https://sellbridge.example.com",
      keys: { deepSeekApiKey: "deepseek-test-key", openAiApiKey: "openai-test-key" },
    });
    const first = await personalize(store, publicationId, original);
    expect(first.description).toBe("Com 2 bolsos, a camiseta é feita de algodão.");
    expect(first.imageUrls).toHaveLength(4);
    expect(first.imageUrls[0]).toBe(cover);
    expect(await personalize(store, publicationId, original)).toEqual(first);
    expect(provider).toHaveBeenCalledTimes(5);
    expectDescriptionRequest(provider.mock.calls[0], original.description);

    for (const call of provider.mock.calls.slice(2)) {
      await expectImageRequest(call);
    }

    const second = await personalize(otherStore, publicationId, original);
    expect(second.description).toBe(original.description);
    expect(second.imageUrls).toHaveLength(4);
    expect(second.imageUrls[1]).not.toBe(first.imageUrls[1]);
    expect(provider).toHaveBeenCalledTimes(9);

    const imageId = first.imageUrls[1]?.split("/").at(-1) ?? "";
    const saved = await findListingAiImage(database, imageId);
    expect(saved).toEqual({ image: Buffer.concat([png, Buffer.from([1])]), mimeType: "image/png" });

    const report = await listingAiCostsByStore(database, new Date(0));
    expect(report.find(({ storeId }) => storeId === store.id)).toMatchObject({
      publications: 1,
      descriptionCostUsdNanos: 354_600,
      imageCostUsdNanos: 80_460_000,
      measuredRequests: 4,
      unmeasuredRequests: 0,
    });
    expect(report.find(({ storeId }) => storeId === otherStore.id)).toMatchObject({
      publications: 1,
      descriptionCostUsdNanos: 177_300,
      imageCostUsdNanos: 53_640_000,
      measuredRequests: 3,
      unmeasuredRequests: 1,
    });
  } finally {
    vi.unstubAllGlobals();
    await database
      .delete(schema.listingAiGenerations)
      .where(inArray(schema.listingAiGenerations.storeId, [store.id, otherStore.id]));
  }
});

it("stops spending when a reserved image step cannot produce a usable gallery", async () => {
  const store = { id: randomUUID(), marketplace: "shopee", shopName: "Photo test" } as const;
  const publicationId = randomUUID();
  const original = { description: "", imageUrls: ["https://media.example.com/cover.png"] };
  const provider = vi.fn<typeof fetch>(async () => Response.json({ data: [] }));
  vi.stubGlobal("fetch", provider);

  try {
    const personalize = createListingAiPersonalizer({
      database,
      appUrl: "https://sellbridge.example.com",
      keys: { deepSeekApiKey: "deepseek-test-key", openAiApiKey: "openai-test-key" },
    });
    await expect(personalize(store, publicationId, original)).resolves.toEqual(original);
    await expect(personalize(store, publicationId, original)).resolves.toEqual(original);
    expect(provider).toHaveBeenCalledTimes(1);
  } finally {
    vi.unstubAllGlobals();
    await database
      .delete(schema.listingAiGenerations)
      .where(eq(schema.listingAiGenerations.storeId, store.id));
  }
});
