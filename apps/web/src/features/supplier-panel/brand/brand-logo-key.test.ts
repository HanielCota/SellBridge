import { describe, expect, it } from "vitest";
import { brandLogoUrl, ownBrandLogoStorageKey } from "./brand-logo-key";

const APP_URL = "https://app.sellbridge.test";
const SUPPLIER = "0b6f7c1e-3f1a-4c55-9a51-6a2f8d2c9e10";
const FILE = "1f0e2d3c-4b5a-4968-8776-655443322110.webp";

describe("ownBrandLogoStorageKey", () => {
  it("finds the stored file of a logo the supplier sent", () => {
    const logoUrl = brandLogoUrl(APP_URL, { supplierId: SUPPLIER, fileName: FILE });

    expect(ownBrandLogoStorageKey(logoUrl, APP_URL, SUPPLIER)).toBe(
      `supplier-logos/${SUPPLIER}/${FILE}`,
    );
  });

  it("leaves a logo link the team typed from another site alone", () => {
    expect(ownBrandLogoStorageKey("https://cdn.example.com/logo.png", APP_URL, SUPPLIER)).toBe(
      null,
    );
  });

  it("leaves a link into another supplier's folder alone", () => {
    const other = brandLogoUrl(APP_URL, {
      supplierId: "7d1e2a3b-4c5d-4e6f-8a9b-0c1d2e3f4a5b",
      fileName: FILE,
    });

    expect(ownBrandLogoStorageKey(other, APP_URL, SUPPLIER)).toBe(null);
  });

  it("leaves a link with extra path segments alone", () => {
    const tricky = `${APP_URL}/api/marcas/logos/${SUPPLIER}/${FILE}/../../x`;

    expect(ownBrandLogoStorageKey(tricky, APP_URL, SUPPLIER)).toBe(null);
  });
});
