import { describe, expect, it } from "vitest";
import { hideAiServiceNames } from "./ai-service-names.ts";
import type { ProblemLogEntry } from "./logger.ts";
import { captureProblem } from "./problem-capture.ts";

const OCCURRED_AT = new Date("2026-12-07T14:02:00Z");
const AI_NAMES = /openai|deepseek|chatgpt|gpt-image/i;

function errorEntry(event: string, fields: Record<string, unknown>): ProblemLogEntry {
  return {
    level: "error",
    event,
    line: JSON.stringify({ level: "error", event, time: "t", ...fields }),
  };
}

describe("AI service names on the team screens", () => {
  it("keeps the out-of-credit notice free of the AI service name", () => {
    const problem = captureProblem(
      errorEntry("listing_ai.listings_held_without_credit", {
        held: 3,
        reason:
          "IA sem crédito: 3 anúncios esperando a foto da capa. Recarregue a conta da OpenAI; eles saem sozinhos depois.",
      }),
      "worker",
      OCCURRED_AT,
    );

    expect(problem?.message).not.toMatch(AI_NAMES);
    expect(JSON.stringify(problem?.context)).not.toMatch(AI_NAMES);
  });

  it("keeps a provider HTTP failure free of the AI service and model names", () => {
    const problem = captureProblem(
      errorEntry("listing_ai.provider_key_refused", {
        provider: "OpenAI",
        model: "gpt-image-2.6-flare",
        error: {
          message: "DeepSeek generation returned HTTP 401 (key_refused; code none, type none)",
        },
      }),
      "worker",
      OCCURRED_AT,
    );

    expect(problem?.message).toBe(
      "IA generation returned HTTP 401 (key_refused; code none, type none)",
    );
    expect(JSON.stringify(problem?.context)).not.toMatch(AI_NAMES);
  });

  it("names the AI only as IA in free text", () => {
    const text = "Recarregue a conta da OpenAI no api.openai.com (ChatGPT, deepseek-flash)";

    expect(hideAiServiceNames(text)).toBe("Recarregue a conta da IA no api.IA.com (IA, IA)");
  });
});
