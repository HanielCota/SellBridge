import { describe, expect, it, vi } from "vitest";
import { createListingAiProvider } from "./listing-ai-provider.ts";

const KEYS = { deepSeekApiKey: "deepseek-test-key", openAiApiKey: "openai-test-key" };
const SOURCE = "Tênis de corrida com cabedal em tecido respirável. Tamanhos 34 a 44.";
const REWRITE = "Com cabedal em tecido respirável, este tênis de corrida vem nos tamanhos 34 a 44.";
const USAGE = { prompt_tokens: 100, completion_tokens: 50 };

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
