import { randomUUID } from "node:crypto";
import { schema } from "@sellbridge/database";
import {
  createListingWithTargets,
  findListingAiDraftJob,
  reserveAutomaticListingAiRetry,
  reserveListingAiDraft,
} from "@sellbridge/database/repositories";
import { LISTING_AI_DESCRIPTION_MODEL } from "@sellbridge/shared/listing-ai";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  createTestProduct,
  createTestStore,
  createTestTenants,
  createWorkerTestEnvironment,
} from "../testing/fixtures.ts";
import { createListingAiProvider } from "../lib/listing-ai-provider.ts";
import {
  GROUP_TITLE_POSITION,
  PRODUCT_TITLE_POSITION,
  writeListingTitle,
} from "./listing-ai-title.ts";

const environment = createWorkerTestEnvironment();
const { database } = environment;
const SUPPLIER_TITLE = "Kit 10 Panos de Prato Algodão Feminino Floral 40x60cm";
const OTHER_RESELLER_TITLE = "Jogo com 10 Panos de Prato Floral Feminino Algodão 40x60cm";
const KEYS = { deepSeekApiKey: "test-key", openAiApiKey: "test-key" };
const cleanups: (() => Promise<void>)[] = [];
let tenantId = "";
let otherTenantId = "";
let productId = "";

beforeAll(async () => {
  const tenants = await createTestTenants(database, 2);
  const product = await createTestProduct(database, {
    sku: `TITLE-${randomUUID().slice(0, 8)}`,
    title: SUPPLIER_TITLE,
    stock: 5,
  });
  await database
    .update(schema.supplierProducts)
    .set({ description: "Panos de prato de algodão." })
    .where(eq(schema.supplierProducts.id, product.productId));
  const [, secondTenantId] = tenants.ids;

  if (secondTenantId === undefined) {
    throw new Error("second tenant not created");
  }

  otherTenantId = secondTenantId;
  tenantId = tenants.first;
  productId = product.productId;
  const otherStore = await createTestStore(environment, otherTenantId);
  await createListingWithTargets(
    database,
    otherTenantId,
    {
      supplierProductId: productId,
      title: OTHER_RESELLER_TITLE,
      description: "Panos de prato de algodão.",
      priceCents: 4990,
    },
    [otherStore.id],
  );
  cleanups.push(tenants.cleanup, product.cleanup);
});

afterAll(async () => {
  for (const cleanup of cleanups) {
    await cleanup();
  }

  await database.$client.end();
});

/** What the stand-in says about the written titles; by default they are all right. */
interface TitleVerdicts {
  /** Titles that state something the supplier did not. */
  readonly wrong?: readonly string[] | Error;
  readonly scores?: Readonly<Record<string, number>> | Error;
}

type Question = "titles" | "facts" | "wording";

function bodyOf(init: RequestInit | undefined) {
  return JSON.parse(typeof init?.body === "string" ? init.body : "{}");
}

function questionOf(init: RequestInit | undefined): Question {
  const instruction = bodyOf(init).messages[0].content;

  if (instruction.includes("against what the supplier states")) {
    return "facts";
  }

  return instruction.includes("copy editor") ? "wording" : "titles";
}

function answer(content: string, usage?: { prompt_tokens: number; completion_tokens: number }) {
  return Response.json({ choices: [{ finish_reason: "stop", message: { content } }], usage });
}

function askedTitles(init: RequestInit | undefined): { index: number; title: string }[] {
  return JSON.parse(bodyOf(init).messages[1].content).titles;
}

function factsAnswer(init: RequestInit | undefined, wrong: TitleVerdicts["wrong"] = []) {
  if (wrong instanceof Error) {
    throw wrong;
  }

  const titles = askedTitles(init).map(({ index, title }) => ({
    index,
    wrong: wrong.includes(title) ? [title] : [],
  }));
  return answer(JSON.stringify({ titles }));
}

function wordingAnswer(init: RequestInit | undefined, scores: TitleVerdicts["scores"]) {
  if (scores instanceof Error) {
    throw scores;
  }

  if (scores === undefined) {
    return answer("no scores");
  }

  const scored = askedTitles(init).map(({ index, title }) => ({
    index,
    score: scores[title] ?? 0,
  }));
  return answer(JSON.stringify({ scores: scored }));
}

/**
 * A DeepSeek stand-in, so no test ever calls the real AI: each title request gets the next
 * answer (the last one repeats), and the questions about the titles get the given verdicts.
 */
function aiConversation(answers: readonly (string | Error)[], verdicts: TitleVerdicts = {}) {
  let asked = 0;
  return vi.fn<typeof fetch>(async (_input, init) => {
    const question = questionOf(init);

    if (question === "facts") {
      return factsAnswer(init, verdicts.wrong);
    }

    if (question === "wording") {
      return wordingAnswer(init, verdicts.scores);
    }

    const next = answers[Math.min(asked, answers.length - 1)] ?? "";
    asked += 1;

    if (next instanceof Error) {
      throw next;
    }

    return answer(next, { prompt_tokens: 120, completion_tokens: 20 });
  });
}

function aiAnswering(title: string) {
  return aiConversation([title]);
}

/** The bodies of the requests that ask for titles, without the questions about them. */
function titleRequests(fetchImplementation: ReturnType<typeof aiConversation>) {
  return fetchImplementation.mock.calls
    .filter(([, init]) => questionOf(init) === "titles")
    .map(([, init]) => bodyOf(init));
}

async function titleDraft(position: number, familyId?: string, product = productId) {
  await database
    .delete(schema.listingAiDrafts)
    .where(eq(schema.listingAiDrafts.supplierProductId, product));
  const reservation = await reserveAutomaticListingAiRetry(database, {
    tenantId,
    supplierProductId: product,
    kind: "title",
    photoPosition: position,
    familyId,
    model: LISTING_AI_DESCRIPTION_MODEL,
    sourceImageUrl: null,
  });

  if (reservation.outcome !== "reserved") {
    throw new Error("title draft not reserved");
  }

  const draft = await findListingAiDraftJob(database, reservation.id);

  if (draft === undefined) {
    throw new Error("title draft not found");
  }

  return draft;
}

/** A product with a short name and no description, like the ones that came out odd. */
async function shortNamedProduct(attributes: Record<string, string> = {}) {
  const product = await createTestProduct(database, {
    sku: `SHORT-${randomUUID().slice(0, 8)}`,
    title: "Tênis Casual Feminino",
    stock: 5,
  });
  await database
    .update(schema.supplierProducts)
    .set({ description: "", mercadoLivreAttributes: attributes })
    .where(eq(schema.supplierProducts.id, product.productId));
  cleanups.push(product.cleanup);
  return product.productId;
}

describe("writeListingTitle", () => {
  it("refuses an AI title that adds a fact the supplier did not write", async () => {
    const fetchImplementation = aiAnswering(
      '"Panos de Prato Floral Feminino 100% Algodão Kit 10 40x60cm"',
    );
    const provider = createListingAiProvider(KEYS, fetchImplementation);
    const draft = await titleDraft(PRODUCT_TITLE_POSITION);

    const outcome = await writeListingTitle(database, provider, draft);

    expect(outcome).toMatchObject({ kind: "failed", reason: "unsupported_claims" });
  });

  it("writes the reseller's own title, without quotes, telling the AI which titles are taken", async () => {
    const fetchImplementation = aiAnswering(
      "“Panos de Prato Kit com 10 Floral Feminino de Algodão 40x60cm”",
    );
    const provider = createListingAiProvider(KEYS, fetchImplementation);
    const draft = await titleDraft(PRODUCT_TITLE_POSITION);

    const outcome = await writeListingTitle(database, provider, draft);

    const body = fetchImplementation.mock.calls[0]?.[1]?.body;
    const request = typeof body === "string" ? JSON.parse(body) : null;
    expect(outcome).toMatchObject({
      kind: "ready",
      result: { title: "Panos de Prato Kit com 10 Floral Feminino de Algodão 40x60cm" },
    });
    expect(request.messages[1].content).toContain(OTHER_RESELLER_TITLE);
    expect(request.messages[0].content).toContain("never repeat one of them");
  });

  it("cuts a title longer than 60 characters at a whole word instead of holding the publication", async () => {
    const tooLong = "Panos de Prato Floral Feminino Algodão 40x60cm Kit com 10 Unidades Lindas";
    const provider = createListingAiProvider(KEYS, aiAnswering(tooLong));
    const draft = await titleDraft(PRODUCT_TITLE_POSITION);

    const outcome = await writeListingTitle(database, provider, draft);

    expect(outcome).toMatchObject({
      kind: "ready",
      result: { title: "Panos de Prato Floral Feminino Algodão 40x60cm Kit com 10" },
    });
  });

  it("tells the AI the words every title must keep and the supplier's description", async () => {
    const fetchImplementation = aiAnswering("Jogo de 10 Panos de Prato Feminino 40x60cm Bordado");
    const provider = createListingAiProvider(KEYS, fetchImplementation);
    const draft = await titleDraft(PRODUCT_TITLE_POSITION);

    await writeListingTitle(database, provider, draft);

    const body = fetchImplementation.mock.calls[0]?.[1]?.body;
    const request = typeof body === "string" ? JSON.parse(body) : null;
    const sent = JSON.parse(request.messages[1].content);
    expect(sent.requiredWords).toEqual(["10", "Panos", "Feminino", "40x60cm"]);
    expect(sent.supplierDescription).toBe("Panos de prato de algodão.");
  });

  it("picks the title that changes the most words against other resellers' titles", async () => {
    const oneWordChanged = "Conjunto 10 Panos de Prato Floral Feminino Algodão 40x60cm";
    const moreDifferent = "Panos de Copa Estampa Floral 10 Feminino Algodão 40x60cm";
    const provider = createListingAiProvider(
      KEYS,
      aiAnswering(`${oneWordChanged}\n${moreDifferent}`),
    );
    const draft = await titleDraft(PRODUCT_TITLE_POSITION);

    const outcome = await writeListingTitle(database, provider, draft);

    expect(outcome).toMatchObject({ kind: "ready", result: { title: moreDifferent } });
  });

  it("asks once more and then uses a title changing one word rather than holding the publication", async () => {
    const oneWordChanged = "Conjunto 10 Panos de Prato Floral Feminino Algodão 40x60cm";
    const fetchImplementation = aiAnswering(oneWordChanged);
    const provider = createListingAiProvider(KEYS, fetchImplementation);
    const draft = await titleDraft(PRODUCT_TITLE_POSITION);

    const outcome = await writeListingTitle(database, provider, draft);

    const requests = titleRequests(fetchImplementation);
    const retry = requests[1];
    expect(requests).toHaveLength(2);
    expect(retry.messages[0].content).toContain("change at least two words");
    expect(outcome).toMatchObject({ kind: "ready", result: { title: oneWordChanged } });
  });

  it("uses the title it already has when the corrected request fails", async () => {
    const oneWordChanged = "Conjunto 10 Panos de Prato Floral Feminino Algodão 40x60cm";
    const fetchImplementation = aiConversation([
      oneWordChanged,
      new Error("The operation timed out"),
    ]);
    const provider = createListingAiProvider(KEYS, fetchImplementation);
    const draft = await titleDraft(PRODUCT_TITLE_POSITION);

    const outcome = await writeListingTitle(database, provider, draft);

    expect(titleRequests(fetchImplementation)).toHaveLength(2);
    expect(outcome).toMatchObject({
      kind: "ready",
      result: { title: oneWordChanged, inputTokens: 120 },
    });
  });

  it("tells the AI the title was too long when the cut dropped a number", async () => {
    const tooLong = "Panos de Prato Floral Feminino Algodão Macio Estampado Kit com 10 40x60cm";
    const fetchImplementation = aiAnswering(tooLong);
    const provider = createListingAiProvider(KEYS, fetchImplementation);
    const draft = await titleDraft(PRODUCT_TITLE_POSITION);

    await writeListingTitle(database, provider, draft);

    const retry = titleRequests(fetchImplementation)[1];
    expect(retry.messages[0].content).toContain("had the wrong length");
  });

  it("picks another title when the best one is a ready draft of a reseller not published yet", async () => {
    const taken = "Panos de Copa Estampa Floral 10 Feminino Algodão 40x60cm";
    const free = "Panos de Cozinha Floral 10 Peças Feminino Algodão 40x60cm";
    const draft = await titleDraft(PRODUCT_TITLE_POSITION);
    await database.insert(schema.listingAiDrafts).values({
      tenantId: otherTenantId,
      supplierProductId: productId,
      kind: "title",
      photoPosition: PRODUCT_TITLE_POSITION,
      attempt: 0,
      status: "ready",
      title: taken,
      model: LISTING_AI_DESCRIPTION_MODEL,
    });
    const provider = createListingAiProvider(KEYS, aiAnswering(`${taken}\n${free}`));

    const outcome = await writeListingTitle(database, provider, draft);

    expect(outcome).toMatchObject({ kind: "ready", result: { title: free } });
  });

  it("refuses a title another reseller already uses for the product", async () => {
    const provider = createListingAiProvider(KEYS, aiAnswering(OTHER_RESELLER_TITLE));
    const draft = await titleDraft(PRODUCT_TITLE_POSITION);

    const outcome = await writeListingTitle(database, provider, draft);

    expect(outcome).toMatchObject({ kind: "failed", reason: "unsupported_claims" });
  });

  it("asks again and prefers other words when the first title only reorders another reseller's", async () => {
    const reordered = "Jogo com 10 Panos de Prato Algodão Feminino Floral 40x60cm";
    const corrected = "Panos de Prato Kit com 10 Floral Feminino de Algodão 40x60cm";
    const fetchImplementation = aiConversation([reordered, corrected]);
    const provider = createListingAiProvider(KEYS, fetchImplementation);
    const draft = await titleDraft(PRODUCT_TITLE_POSITION);

    const outcome = await writeListingTitle(database, provider, draft);

    const retry = titleRequests(fetchImplementation)[1];
    expect(outcome).toMatchObject({
      kind: "ready",
      result: { title: corrected, inputTokens: 240, textOutputTokens: 40 },
    });
    expect(retry.messages[0].content).toContain("change at least two words");
    expect(retry.messages[1].content).toContain(reordered);
  });

  it("does not give back one of her earlier AI titles when she asks for a rewrite", async () => {
    const earlierTitle = "Panos de Prato Kit com 10 Floral Feminino de Algodão 40x60cm";
    const automatic = await titleDraft(PRODUCT_TITLE_POSITION);
    await database
      .update(schema.listingAiDrafts)
      .set({ status: "ready", title: earlierTitle })
      .where(eq(schema.listingAiDrafts.id, automatic.id));
    const rewrite = await reserveListingAiDraft(database, {
      tenantId,
      supplierProductId: productId,
      kind: "title",
      photoPosition: PRODUCT_TITLE_POSITION,
      model: LISTING_AI_DESCRIPTION_MODEL,
      sourceImageUrl: null,
    });
    const draft =
      rewrite.outcome === "reserved"
        ? await findListingAiDraftJob(database, rewrite.id)
        : undefined;

    if (draft === undefined) {
      throw new Error("rewrite draft not reserved");
    }

    const provider = createListingAiProvider(KEYS, aiAnswering(earlierTitle));

    const outcome = await writeListingTitle(database, provider, draft);

    expect(outcome).toMatchObject({ kind: "failed", reason: "unsupported_claims" });
  });

  it("uses the source name of the reserved family when the same product belongs to two", async () => {
    const familyNames = ["Toalhas de Banho Algodão", "Panos de Prato Algodão 40x60cm"];
    const families = await database
      .insert(schema.listingFamilies)
      .values(familyNames.map((name) => ({ tenantId, name })))
      .returning();
    const second = families[1];
    if (second === undefined) {
      throw new Error("expected two families");
    }
    await database.insert(schema.listings).values(
      families.map((family) => ({
        tenantId,
        supplierProductId: productId,
        familyId: family.id,
        title: family.name,
        description: "Descrição da família para teste.",
        priceCents: 4_990,
      })),
    );

    const generated = "Panos para Prato de Algodão 40x60cm";
    const fetchImplementation = aiAnswering(generated);
    const provider = createListingAiProvider(KEYS, fetchImplementation);
    const draft = await titleDraft(GROUP_TITLE_POSITION, second.id);
    const outcome = await writeListingTitle(database, provider, draft);
    const body = fetchImplementation.mock.calls[0]?.[1]?.body;

    expect(body).toContain(second.name);
    expect(body).not.toContain(familyNames[0]);
    expect(outcome).toMatchObject({ kind: "ready", result: { title: generated } });
  });

  it("does not name a group the product is not published in", async () => {
    const fetchImplementation = aiAnswering("Panos de Prato Floral Feminino de Algodão");
    const provider = createListingAiProvider(KEYS, fetchImplementation);
    const draft = await titleDraft(GROUP_TITLE_POSITION);

    const outcome = await writeListingTitle(database, provider, draft);

    expect(outcome).toEqual({ kind: "failed", reason: "source_unavailable", usage: null });
    expect(fetchImplementation).not.toHaveBeenCalled();
  });

  it("publishes the natural rewrite of a short name instead of an odd one", async () => {
    const provider = createListingAiProvider(
      KEYS,
      aiConversation(
        ["Tênis Feminino Casuais\nTênis Casual para Feminino\nTênis Feminino Casual"],
        {
          scores: {
            "Tênis Feminino Casuais": 2,
            "Tênis Casual para Feminino": 3,
            "Tênis Feminino Casual": 10,
          },
        },
      ),
    );
    const draft = await titleDraft(PRODUCT_TITLE_POSITION, undefined, await shortNamedProduct());

    const outcome = await writeListingTitle(database, provider, draft);

    expect(outcome).toMatchObject({ kind: "ready", result: { title: "Tênis Feminino Casual" } });
  });

  it("uses the best written title that invents nothing when none reads well", async () => {
    const fetchImplementation = aiConversation(
      ["Tênis Feminino Modelo Casual\nTênis Feminino Tipo Casual\nTênis Feminino Leve"],
      {
        wrong: ["Tênis Feminino Leve"],
        scores: {
          "Tênis Feminino Modelo Casual": 5,
          "Tênis Feminino Tipo Casual": 3,
          "Tênis Feminino Leve": 9,
        },
      },
    );
    const provider = createListingAiProvider(KEYS, fetchImplementation);
    const draft = await titleDraft(PRODUCT_TITLE_POSITION, undefined, await shortNamedProduct());

    const outcome = await writeListingTitle(database, provider, draft);

    expect(titleRequests(fetchImplementation)[1].messages[0].content).toContain(
      "did not read as correct, natural Portuguese",
    );
    expect(outcome).toMatchObject({
      kind: "ready",
      result: { title: "Tênis Feminino Modelo Casual" },
    });
  });

  it("keeps a checked title when only the wording scores fail", async () => {
    const title = "Tênis Feminino Casual";
    const provider = createListingAiProvider(
      KEYS,
      aiConversation([title], { scores: new Error("The operation timed out") }),
    );
    const draft = await titleDraft(PRODUCT_TITLE_POSITION, undefined, await shortNamedProduct());

    const outcome = await writeListingTitle(database, provider, draft);

    expect(outcome).toMatchObject({ kind: "ready", result: { title } });
  });

  it("gives the AI the colour and the material of the product sheet, but no number", async () => {
    const fetchImplementation = aiAnswering("Tênis Feminino Casual em Lona");
    const provider = createListingAiProvider(KEYS, fetchImplementation);
    const product = await shortNamedProduct({
      COLOR: "Preto",
      UPPER_MATERIAL: "Lona",
      LINING_MATERIAL: "100% algodão",
      GTIN: "7891234567895",
    });
    const draft = await titleDraft(PRODUCT_TITLE_POSITION, undefined, product);

    await writeListingTitle(database, provider, draft);

    const sent = JSON.parse(titleRequests(fetchImplementation)[0].messages[1].content);
    expect(sent.sheetFacts.toSorted()).toEqual(["Lona", "Preto"]);
  });

  it("writes no title when every option states something the supplier did not", async () => {
    const options = ["Meia para Tênis Feminino", "Tênis Feminino Impermeável"];
    const fetchImplementation = aiConversation([options.join("\n")], {
      wrong: options,
      scores: Object.fromEntries(options.map((title) => [title, 10])),
    });
    const provider = createListingAiProvider(KEYS, fetchImplementation);
    const draft = await titleDraft(PRODUCT_TITLE_POSITION, undefined, await shortNamedProduct());

    const outcome = await writeListingTitle(database, provider, draft);

    const requests = titleRequests(fetchImplementation);
    expect(outcome).toMatchObject({ kind: "failed", reason: "unsupported_claims" });
    expect(requests).toHaveLength(2);
    expect(requests[1].messages[0].content).toContain("stated something the supplier did not");
  });

  it("never uses a title whose facts could not be checked", async () => {
    const provider = createListingAiProvider(
      KEYS,
      aiConversation(["Tênis Feminino Casual"], { wrong: new Error("The operation timed out") }),
    );
    const draft = await titleDraft(PRODUCT_TITLE_POSITION, undefined, await shortNamedProduct());

    const writing = writeListingTitle(database, provider, draft);

    await expect(writing).rejects.toThrow("The operation timed out");
  });
});
