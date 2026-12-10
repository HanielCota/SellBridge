import {
  LABEL_NOT_READY_CAUSE,
  LABEL_WAIT_STEP_CAUSES,
  marketplaceError,
} from "@sellbridge/marketplaces";
import { describe, expect, it } from "vitest";
import { slowLabelReport } from "./label-slow-report";

function waiting(causes: readonly string[], issues: readonly string[] = []) {
  return marketplaceError("A Shopee ainda está preparando a etiqueta.", {
    retryable: true,
    causes: [LABEL_NOT_READY_CAUSE, ...causes],
    issues,
  });
}

describe("slowLabelReport", () => {
  it("names the missing tracking number and keeps Shopee's own words", () => {
    const report = slowLabelReport(
      waiting([LABEL_WAIT_STEP_CAUSES.tracking_number], ["Tracking number is being generated"]),
    );

    expect(report.reason).toContain("ainda não deu o código de rastreio");
    expect(report.marketplaceAnswer).toBe("Tracking number is being generated");
  });

  it("names the label file Shopee never finished", () => {
    const report = slowLabelReport(waiting([LABEL_WAIT_STEP_CAUSES.document_processing]));

    expect(report.reason).toContain("não terminou de montar o arquivo da etiqueta");
    expect(report.marketplaceAnswer).toBeNull();
  });

  it("falls back to a general reason when the step is unknown", () => {
    const report = slowLabelReport(new Error("not a marketplace error"));

    expect(report.reason).toBe(
      "Uma etiqueta esperou 10 minutos e o marketplace ainda não a liberou",
    );
    expect(report.marketplaceAnswer).toBeNull();
  });
});
