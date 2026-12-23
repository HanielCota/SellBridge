import { describe, expect, it, vi } from "vitest";
import { ListingAiProviderError } from "./listing-ai-provider.ts";
import { checkSameProduct, PRODUCT_CHECK_MODEL } from "./product-check.ts";

const USAGE = {
  input_tokens: 3_000,
  input_tokens_details: { cached_tokens: 1_000 },
  output_tokens: 100,
};

function answering(response: Response) {
  const fetchImplementation = vi.fn<typeof fetch>(async () => response);
  const check = () =>
    checkSameProduct({
      apiKey: "openai-test-key",
      fetchImplementation,
      supplierPhoto: { bytes: new Uint8Array([1]), mimeType: "image/jpeg" },
      aiPhoto: { bytes: new Uint8Array([2]), mimeType: "image/png" },
    });
  return { fetchImplementation, check };
}

function verdictResponse(text: string, status = "completed") {
  return Response.json({
    status,
    output: [
      { type: "reasoning", content: [] },
      { type: "message", content: [{ type: "output_text", text }] },
    ],
    usage: USAGE,
  });
}

describe("checkSameProduct", () => {
  it("sends the supplier photo first and reads the differences with their cost", async () => {
    const answer = { sameProduct: false, differences: ["logo is missing"] };
    const { fetchImplementation, check } = answering(verdictResponse(JSON.stringify(answer)));

    const result = await check();

    expect(result.verdict).toEqual(answer);
    expect(result.usage?.costUsdNanos).toBe(2_000 * 1_000 + 1_000 * 50 + 100 * 5_000);
    const init = fetchImplementation.mock.calls[0]?.[1];
    const body = JSON.parse(typeof init?.body === "string" ? init.body : "");
    expect(body).toMatchObject({ model: PRODUCT_CHECK_MODEL, store: false });
    expect(
      body.input[0].content.slice(1).map((part: { image_url: string }) => part.image_url),
    ).toEqual(["data:image/jpeg;base64,AQ==", "data:image/png;base64,Ag=="]);
  });

  it("gives no verdict when the answer is not the expected JSON", async () => {
    const { check } = answering(verdictResponse("looks the same to me"));

    expect(await check()).toMatchObject({ verdict: null, usage: { inputTokens: 3_000 } });
  });

  it("gives no verdict when the answer was cut short", async () => {
    const text = JSON.stringify({ sameProduct: true, differences: [] });
    const { check } = answering(verdictResponse(text, "incomplete"));

    expect((await check()).verdict).toBeNull();
  });

  it("throws the provider's refusal when the credit ran out", async () => {
    const { check } = answering(
      Response.json({ error: { code: "credit_balance_exhausted" } }, { status: 429 }),
    );

    const refused = check();

    await expect(refused).rejects.toBeInstanceOf(ListingAiProviderError);
    await expect(refused).rejects.toMatchObject({ refusal: "out_of_credit" });
  });
});
