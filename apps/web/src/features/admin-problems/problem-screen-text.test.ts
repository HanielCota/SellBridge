import type { ProblemDetail } from "@sellbridge/database/repositories";
import { describe, expect, it } from "vitest";
import { technicalDetailsOf, withScreenMessage } from "./problem-screen-text";

const AI_NAMES = /openai|deepseek|gpt-image/i;

const storedBeforeTheChange: ProblemDetail = {
  id: "problem-1",
  service: "worker",
  area: "publishing",
  event: "listing_ai.listings_held_without_credit",
  message:
    "IA sem crédito: 2 anúncios esperando a foto da capa. Recarregue a conta da OpenAI; eles saem sozinhos depois.",
  occurrences: 4,
  firstSeenAt: new Date("2026-12-06T10:00:00Z"),
  lastSeenAt: new Date("2026-12-07T10:00:00Z"),
  resolvedAt: null,
  accountName: null,
  accountUserId: null,
  storeName: null,
  tenantId: null,
  storeConnectionId: null,
  listingTargetId: null,
  context: { provider: "DeepSeek", model: "gpt-image-2.6-flare" },
  resolvedByName: null,
};

describe("problems saved before AI names were hidden", () => {
  it("shows the stored message without the AI service name", () => {
    const shown = withScreenMessage(storedBeforeTheChange);

    expect(shown.message).toBe(
      "IA sem crédito: 2 anúncios esperando a foto da capa. Recarregue a conta da IA; eles saem sozinhos depois.",
    );
  });

  it("shows the technical details without AI service or model names", () => {
    const details = technicalDetailsOf(storedBeforeTheChange, storedBeforeTheChange.context);

    expect(details).not.toMatch(AI_NAMES);
  });
});
