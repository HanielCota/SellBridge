import { describe, expect, it, vi } from "vitest";
import {
  createListingAiProvider,
  ListingAiProviderError,
  photoPrompt,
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

describe("photoPrompt", () => {
  it("puts the cover on plain white seen from the front", () => {
    const prompt = photoPrompt({ angle: "front", whiteBackground: true });

    expect(prompt).toContain("straight-on front view");
    expect(prompt).toContain("plain pure white (#FFFFFF)");
  });

  it("keeps the supplier's scene and changes only the angle on the other photos", () => {
    const prompt = photoPrompt({ angle: "threeQuarter", whiteBackground: false });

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
    const photo = { angle: "topDown", whiteBackground: false } as const;

    const result = await provider.image({ bytes: PNG, mimeType: "image/png" }, photo);

    const form = fetchImplementation.mock.calls[0]?.[1]?.body;
    expect(form instanceof FormData ? form.get("prompt") : null).toBe(photoPrompt(photo));
    expect(result.value?.imageMimeType).toBe("image/png");
  });
});

describe("providerRefusal", () => {
  it("tells a credit that ran out from a passing rate limit", () => {
    expect(providerRefusal(429, "insufficient_quota")).toBe("out_of_credit");
    expect(providerRefusal(402, null)).toBe("out_of_credit");
    expect(providerRefusal(429, "rate_limit_exceeded")).toBe("unavailable");
  });

  it("treats 401 and 403 as a refused key", () => {
    expect(providerRefusal(401, "invalid_api_key")).toBe("key_refused");
    expect(providerRefusal(403, null)).toBe("key_refused");
  });
});

describe("a refused image request", () => {
  it("says the OpenAI credit ran out when the answer is insufficient_quota", async () => {
    const fetchImplementation = vi.fn<typeof fetch>(async () =>
      Response.json(
        { error: { code: "insufficient_quota", type: "insufficient_quota" } },
        { status: 429 },
      ),
    );
    const provider = createListingAiProvider(KEYS, fetchImplementation);
    const photo = { angle: "front", whiteBackground: true } as const;

    const request = provider.image({ bytes: PNG, mimeType: "image/png" }, photo);

    await expect(request).rejects.toBeInstanceOf(ListingAiProviderError);
    await expect(request).rejects.toMatchObject({ provider: "OpenAI", refusal: "out_of_credit" });
  });
});
