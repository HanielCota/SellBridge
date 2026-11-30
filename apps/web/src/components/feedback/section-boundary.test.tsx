import { AppError } from "@sellbridge/shared/errors";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ErrorState } from "./error-state";
import { sectionErrorMessage, sectionReportRoute } from "./section-boundary";

describe("sectionErrorMessage", () => {
  it("keeps a message we wrote for the person", () => {
    const error = new AppError("VALIDATION", "Confira o CNPJ e tente de novo.");

    expect(sectionErrorMessage(error)).toBe("Confira o CNPJ e tente de novo.");
  });

  it("falls back to the section default for a bug", () => {
    const error = new TypeError("Cannot read properties of undefined (reading 'map')");

    expect(sectionErrorMessage(error)).toBeUndefined();
  });

  it("falls back to the section default for an empty message", () => {
    expect(sectionErrorMessage(new Error("  "))).toBeUndefined();
  });
});

describe("sectionReportRoute", () => {
  it("names the route template and the section", () => {
    expect(sectionReportRoute("/_app/integracoes", "api-keys")).toBe("/_app/integracoes#api-keys");
  });
});

describe("ErrorState", () => {
  it("shows the support code when the report has one", () => {
    const markup = renderToStaticMarkup(<ErrorState reportId="abc-123" />);

    expect(markup).toContain("Se for falar com o Suporte, mande este código: abc-123");
  });

  it("shows no support line while the report has no code", () => {
    const markup = renderToStaticMarkup(<ErrorState reportId={null} />);

    expect(markup).not.toContain("Suporte");
  });
});
