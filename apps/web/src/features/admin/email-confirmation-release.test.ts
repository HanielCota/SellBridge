import { describe, expect, it } from "vitest";
import { emailConfirmationRefusal } from "./email-confirmation-release";

const request = { adminId: "admin-1", userId: "user-1", alreadyVerified: false, visiting: false };

describe("emailConfirmationRefusal", () => {
  it("lets the team confirm a customer's unconfirmed e-mail", () => {
    const refusal = emailConfirmationRefusal(request);

    expect(refusal).toBeNull();
  });

  it("refuses from inside a visit to the customer's account", () => {
    const refusal = emailConfirmationRefusal({ ...request, visiting: true });

    expect(refusal).toContain("Saia da conta do cliente");
  });

  it("refuses the admin's own account", () => {
    const refusal = emailConfirmationRefusal({ ...request, userId: "admin-1" });

    expect(refusal).toContain("sua própria conta");
  });

  it("refuses an e-mail that is already confirmed", () => {
    const refusal = emailConfirmationRefusal({ ...request, alreadyVerified: true });

    expect(refusal).toContain("já está confirmado");
  });
});
