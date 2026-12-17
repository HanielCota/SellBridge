import { installPortugueseZodMessages } from "@sellbridge/shared/zod-messages";
import { describe, expect, test } from "vitest";
import { z } from "zod";
import { describeError } from "@/lib/error-diagnostics";
import { toUserFacingError } from "@/lib/server/user-facing-error";
import { cardFormSchema } from "./card-form";

installPortugueseZodMessages();

const NOW = new Date("2026-11-29T12:00:00Z");
/** The same input `payParcelByCardFn` checks before anything runs. */
const serverInput = z.object({ shipmentId: z.uuid(), card: cardFormSchema(() => NOW) });
const typedNumber = "4111111111111112";
const typedCode = "73195";
const valid = {
  number: "4111 1111 1111 1111",
  holderName: "ANA REVENDEDORA",
  expiry: "05/31",
  securityCode: "123",
  holderDocument: "529.982.247-25",
  phone: "(11) 98765-4321",
  cep: "01001-000",
  addressNumber: "10",
};

/** How TanStack Start refuses invalid input: a plain Error whose message is the issue list. */
async function refusalFor(card: Record<string, unknown>): Promise<Error> {
  const result = await serverInput["~standard"].validate({
    shipmentId: "6a1f4d7e-9a43-4b2d-8c3e-4f505f0c9a3e",
    card,
  });
  if (result.issues === undefined) throw new Error("expected the card to be refused");
  return new Error(JSON.stringify(result.issues));
}

describe("a card refused by validation", () => {
  const cases: { name: string; card: Record<string, unknown> }[] = [
    { name: "a mistyped number", card: { ...valid, number: typedNumber, securityCode: typedCode } },
    { name: "a number sent as a number", card: { ...valid, number: Number(typedNumber) } },
    { name: "a number too long", card: { ...valid, number: `${typedNumber}${"9".repeat(30)}` } },
    { name: "an expired card", card: { ...valid, number: typedNumber, expiry: "01/20" } },
  ];

  for (const { name, card } of cases) {
    test(`keeps ${name} out of the answer and the logged diagnostic`, async () => {
      const refusal = await refusalFor(card);

      const answer = toUserFacingError(refusal).error;
      const shown = answer instanceof Error ? answer.message : String(answer);
      const logged = JSON.stringify(describeError(refusal));

      for (const text of [refusal.message, shown, logged]) {
        expect(text).not.toContain(typedNumber);
        expect(text).not.toContain(typedCode);
      }
    });
  }
});
