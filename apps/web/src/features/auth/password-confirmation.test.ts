import { describe, expect, it } from "vitest";
import {
  CONFIRMATION_EMPTY_MESSAGE,
  CONFIRMATION_MISMATCH_MESSAGE,
  confirmationProblem,
} from "./password-confirmation";

describe("confirmationProblem", () => {
  it("accepts the same password typed twice", () => {
    expect(confirmationProblem("senha-boa-1", "senha-boa-1")).toBeNull();
  });

  it("asks for the password again when the second field is empty", () => {
    expect(confirmationProblem("senha-boa-1", "")).toBe(CONFIRMATION_EMPTY_MESSAGE);
  });

  it("says the two passwords differ and how to fix it", () => {
    expect(confirmationProblem("senha-boa-1", "senha-boa-2")).toBe(CONFIRMATION_MISMATCH_MESSAGE);
  });
});
