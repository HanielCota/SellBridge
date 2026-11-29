import { describe, expect, it } from "vitest";
import { readProductCsvFile } from "./read-product-csv";

describe("readProductCsvFile", () => {
  it("keeps the accents of a CSV that Excel saved in Windows-1252", async () => {
    // "Açúcar" in Windows-1252: ç is 0xE7 and ú is 0xFA.
    const bytes = Uint8Array.from([0x41, 0xe7, 0xfa, 0x63, 0x61, 0x72]);
    const file = new File([bytes], "produtos.csv", { type: "text/csv" });

    const text = await readProductCsvFile(file);

    expect(text).toBe("Açúcar");
  });

  it("reads a UTF-8 CSV as it is", async () => {
    const file = new File(["sku;titulo\nA-1;Pão de queijo\n"], "produtos.csv");

    const text = await readProductCsvFile(file);

    expect(text).toBe("sku;titulo\nA-1;Pão de queijo\n");
  });
});
