import { describe, expect, it, vi } from "vitest";
import {
  createListingAiProvider,
  ListingAiProviderError,
  galleryPrompt,
  providerRefusal,
} from "./listing-ai-provider.ts";

const KEYS = { deepSeekApiKey: "deepseek-test-key", openAiApiKey: "openai-test-key" };
const SOURCE = "Tênis de corrida com cabedal em tecido respirável. Tamanhos 34 a 44.";
const REWRITE = "Com cabedal em tecido respirável, este tênis de corrida vem nos tamanhos 34 a 44.";
const USAGE = { prompt_tokens: 100, completion_tokens: 50 };
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jK2sAAAAASUVORK5CYII=",
  "base64",
);

function deepSeekAnswer(content: string) {
  return Response.json({
    choices: [{ finish_reason: "stop", message: { content } }],
    usage: USAGE,
  });
}

function providerAnswering(rewrite: string, claimCheck: string) {
  const answers = [deepSeekAnswer(rewrite), deepSeekAnswer(claimCheck)];
  const fetchImplementation = vi.fn<typeof fetch>(async () => {
    const answer = answers.shift();

    if (answer === undefined) {
      throw new Error("Unexpected provider call");
    }

    return answer;
  });
  return { fetchImplementation, provider: createListingAiProvider(KEYS, fetchImplementation) };
}

function claimCheckBody(fetchImplementation: ReturnType<typeof vi.fn<typeof fetch>>): unknown {
  const init = fetchImplementation.mock.calls[1]?.[1];
  return JSON.parse(typeof init?.body === "string" ? init.body : "");
}

describe("description", () => {
  it("refuses a rewrite that adds a claim the source does not make", async () => {
    const invented = `${REWRITE} Indicado para uso esportivo.`;
    const { provider } = providerAnswering(
      invented,
      JSON.stringify({ unsupportedClaims: ["Indicado para uso esportivo"] }),
    );

    const result = await provider.description(SOURCE, "Start with the main function.");

    expect(result.value).toBeNull();
  });

  it("keeps a rewrite whose claims all come from the source and counts both requests", async () => {
    const { provider, fetchImplementation } = providerAnswering(
      REWRITE,
      JSON.stringify({ unsupportedClaims: [] }),
    );

    const result = await provider.description(SOURCE, "Start with the main function.");

    expect(result.value).toBe(REWRITE);
    expect(result.usage).toMatchObject({ inputTokens: 200, textOutputTokens: 100 });
    expect(claimCheckBody(fetchImplementation)).toMatchObject({
      response_format: { type: "json_object" },
      messages: [
        { role: "system" },
        { role: "user", content: JSON.stringify({ source: SOURCE, rewrite: REWRITE }) },
      ],
    });
  });

  it("refuses the rewrite when the claim check answer cannot be read", async () => {
    const { provider } = providerAnswering(REWRITE, "Tudo certo.");

    const result = await provider.description(SOURCE, "Start with the main function.");

    expect(result.value).toBeNull();
  });
});

describe("description colours", () => {
  it("refuses a rewrite with a colour the supplier did not write, even when the AI check passes it", async () => {
    const { provider } = providerAnswering(
      "Calçado casual azul, feito em lona.",
      JSON.stringify({ unsupportedClaims: [] }),
    );

    const result = await provider.description("Tênis casual rosa em lona.", "");

    expect(result.value).toBeNull();
  });
});

/** The title request sent to the AI for a product with this brand. */
async function requestedTitle(brand: string | null) {
  const { provider, fetchImplementation } = providerAnswering("Bolsa Pequena para Festa", "");

  await provider.titles({
    sourceTitle: "Bolsa Pequena de Festa",
    brand,
    grouped: false,
    avoidTitles: [],
    requiredWords: ["Bolsa"],
    sourceDescription: "Bolsa pequena de festa.",
    sheetFacts: [],
    approach: "Start with the product type, then the brand.",
  });

  const init = fetchImplementation.mock.calls[0]?.[1];
  const body = JSON.parse(typeof init?.body === "string" ? init.body : "");
  return {
    instruction: body.messages[0].content,
    brand: JSON.parse(body.messages[1].content).brand,
  };
}

describe("title", () => {
  it("shows the AI every title it must not repeat, not only the first twenty", async () => {
    const avoidTitles = Array.from({ length: 25 }, (_, index) => `Tênis Corrida Modelo ${index}`);
    const { provider, fetchImplementation } = providerAnswering("Tênis para Corrida Leve", "");

    await provider.titles({
      sourceTitle: "Tênis de Corrida",
      brand: null,
      grouped: false,
      avoidTitles,
      requiredWords: ["Tênis"],
      sourceDescription: "Tênis leve de corrida.",
      sheetFacts: [],
      approach: "Start with the product type.",
    });

    const init = fetchImplementation.mock.calls[0]?.[1];
    const body = JSON.parse(typeof init?.body === "string" ? init.body : "");
    const userMessage = JSON.parse(body.messages[1].content);
    expect(userMessage.avoidTitles).toEqual(avoidTitles);
  });

  it("returns each title of the answer without numbering, quotes or repeats", async () => {
    const answer =
      '1. "Tênis para Corrida Leve"\n2) Tênis Leve de Corrida\n\nTênis Leve de Corrida';
    const { provider } = providerAnswering(answer, "");

    const result = await provider.titles({
      sourceTitle: "Tênis de Corrida",
      brand: null,
      grouped: false,
      avoidTitles: [],
      requiredWords: ["Tênis"],
      sourceDescription: "Tênis leve de corrida.",
      sheetFacts: [],
      approach: "Start with the product type.",
    });

    expect(result.value).toEqual(["Tênis para Corrida Leve", "Tênis Leve de Corrida"]);
  });

  it.each(["Generica", "GENÉRICA", "Genérico", "Sem marca", "NOVO", "", null])(
    "asks for a title without a brand when the supplier's brand is %j",
    async (brand) => {
      const request = await requestedTitle(brand);

      expect(request.brand).toBeNull();
      expect(request.instruction).toContain("No brand was supplied");
    },
  );

  it("gives the AI a real brand to keep in the title", async () => {
    const request = await requestedTitle("Tramontina");

    expect(request.brand).toBe("Tramontina");
    expect(request.instruction).not.toContain("No brand was supplied");
  });
});

describe("galleryPrompt", () => {
  it("keeps the supplier's scene and changes only the angle", () => {
    const prompt = galleryPrompt("threeQuarter");

    expect(prompt).toContain("Change only the camera angle: a three-quarter view");
    expect(prompt).toContain("Background, lighting, the accessories");
    expect(prompt).not.toContain("#FFFFFF");
  });
});

describe("image", () => {
  it("sends the angle prompt with the supplier photo", async () => {
    const fetchImplementation = vi.fn<typeof fetch>(async () =>
      Response.json({
        data: [{ b64_json: Buffer.concat([PNG, Buffer.from([1])]).toString("base64") }],
      }),
    );
    const provider = createListingAiProvider(KEYS, fetchImplementation);
    const prompt = galleryPrompt("topDown");

    const result = await provider.image({ bytes: PNG, mimeType: "image/png" }, prompt);

    const form = fetchImplementation.mock.calls[0]?.[1]?.body;
    expect(form instanceof FormData ? form.get("prompt") : null).toBe(prompt);
    expect(result.value?.imageMimeType).toBe("image/png");
  });
});

function error(code: string | null, type: string | null = null) {
  return { code, type };
}

describe("providerRefusal", () => {
  it("tells a credit that ran out from a passing rate limit", () => {
    expect(providerRefusal(429, error("insufficient_quota"))).toBe("out_of_credit");
    expect(providerRefusal(402, error(null))).toBe("out_of_credit");
    expect(providerRefusal(429, error("rate_limit_exceeded", "rate_limit_error"))).toBe(
      "rate_limited",
    );
    expect(providerRefusal(429, error(null))).toBe("rate_limited");
  });

  it("reads the credit and spend limit codes OpenAI answers today", () => {
    expect(providerRefusal(429, error("credit_balance_exhausted", "insufficient_quota"))).toBe(
      "out_of_credit",
    );
    expect(providerRefusal(429, error("organization_spend_limit_exceeded"))).toBe("out_of_credit");
    expect(providerRefusal(429, error("project_spend_limit_exceeded"))).toBe("out_of_credit");
    expect(providerRefusal(429, error("api_key_spend_limit_exceeded"))).toBe("out_of_credit");
    expect(providerRefusal(429, error("organization_usage_limit_exceeded"))).toBe("out_of_credit");
    expect(providerRefusal(429, error("a_new_billing_code", "insufficient_quota"))).toBe(
      "out_of_credit",
    );
  });

  it("treats 401 and 403 as a refused key", () => {
    expect(providerRefusal(401, error("invalid_api_key"))).toBe("key_refused");
    expect(providerRefusal(403, error(null))).toBe("key_refused");
  });

  it("treats a server error as passing", () => {
    expect(providerRefusal(503, error("server_is_overloaded", "service_unavailable_error"))).toBe(
      "unavailable",
    );
  });
});

describe("a refused image request", () => {
  it("says the OpenAI credit ran out when the answer is credit_balance_exhausted", async () => {
    const fetchImplementation = vi.fn<typeof fetch>(async () =>
      Response.json(
        { error: { code: "credit_balance_exhausted", type: "insufficient_quota" } },
        { status: 429 },
      ),
    );
    const provider = createListingAiProvider(KEYS, fetchImplementation);

    const request = provider.image({ bytes: PNG, mimeType: "image/png" }, "prompt");

    await expect(request).rejects.toMatchObject({
      provider: "OpenAI",
      refusal: "out_of_credit",
      errorCode: { code: "credit_balance_exhausted", type: "insufficient_quota" },
    });
  });

  it("says the OpenAI credit ran out when the answer is insufficient_quota", async () => {
    const fetchImplementation = vi.fn<typeof fetch>(async () =>
      Response.json(
        { error: { code: "insufficient_quota", type: "insufficient_quota" } },
        { status: 429 },
      ),
    );
    const provider = createListingAiProvider(KEYS, fetchImplementation);

    const request = provider.image({ bytes: PNG, mimeType: "image/png" }, "prompt");

    await expect(request).rejects.toBeInstanceOf(ListingAiProviderError);
    await expect(request).rejects.toMatchObject({ provider: "OpenAI", refusal: "out_of_credit" });
  });
});

describe("title facts", () => {
  const REVIEW = {
    sourceTitle: "Tênis Casual Feminino Rosa",
    sourceDescription: "",
    sheetFacts: [],
    titles: ["Tênis Feminino Casual Rosa", "Tênis Rosa Impermeável", "Tênis Casual Rosa"],
  };

  it("drops a title that states something else and one the answer leaves out", async () => {
    const titles = [
      { index: 0, wrong: [] },
      { index: 1, wrong: ["Impermeável"] },
    ];
    const { provider } = providerAnswering(JSON.stringify({ titles }), "");

    const result = await provider.checkTitleFacts(REVIEW);

    expect(result.value).toEqual(["Tênis Feminino Casual Rosa"]);
  });

  it("drops every title when the answer cannot be read", async () => {
    const { provider } = providerAnswering("all good", "");

    const result = await provider.checkTitleFacts(REVIEW);

    expect(result.value).toEqual([]);
  });
});
