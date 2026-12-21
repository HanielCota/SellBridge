import { describe, expect, it } from "vitest";
import { bannedLeftOutOfRetry } from "./retry-messages";

describe("bannedLeftOutOfRetry", () => {
  it("names one banned publication in the singular", () => {
    const message = bannedLeftOutOfRetry(1);

    expect(message).toBe(
      "1 publicação bloqueada pela Shopee ficou de fora. Para vender de novo, exclua a publicação e publique de novo.",
    );
  });

  it("names several banned publications in the plural", () => {
    const message = bannedLeftOutOfRetry(2);

    expect(message).toBe(
      "2 publicações bloqueadas pela Shopee ficaram de fora. Para vender de novo, exclua as publicações e publique de novo.",
    );
  });
});
