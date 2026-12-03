import { describe, expect, test } from "vitest";
import { isFormSwitchFresh, markFormSwitch } from "./form-switch";

describe("isFormSwitchFresh", () => {
  test("is true right after a swap between the two forms", () => {
    markFormSwitch(1_000);

    const fresh = isFormSwitchFresh(1_400);

    expect(fresh).toBe(true);
  });

  test("is false once the quiet window has passed", () => {
    markFormSwitch(1_000);

    const fresh = isFormSwitchFresh(3_000);

    expect(fresh).toBe(false);
  });
});
