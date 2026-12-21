import { describe, expect, it } from "vitest";
import { saveLabelPrinter, savedLabelPrinter } from "./label-printer-preference";

function memoryStorage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
  };
}

describe("label printer preference", () => {
  it("brings back the printer saved last", () => {
    const storage = memoryStorage();

    saveLabelPrinter(storage, "zpl");

    expect(savedLabelPrinter(storage)).toBe("zpl");
  });

  it("starts on the common printer when nothing was saved", () => {
    expect(savedLabelPrinter(memoryStorage())).toBe("pdf");
    expect(savedLabelPrinter(null)).toBe("pdf");
  });

  it("ignores a saved value that is not a printer", () => {
    const storage = memoryStorage();
    storage.setItem("sellbridge-label-printer", "laser");

    expect(savedLabelPrinter(storage)).toBe("pdf");
  });

  it("keeps the default when the browser refuses its storage", () => {
    const refusing = {
      getItem: () => {
        throw new Error("SecurityError");
      },
    };

    expect(savedLabelPrinter(refusing)).toBe("pdf");
  });
});
