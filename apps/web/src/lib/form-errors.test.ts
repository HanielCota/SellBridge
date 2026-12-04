import { describe, expect, it } from "vitest";
import { allErrorsByField, firstErrorByField } from "./form-errors";

describe("firstErrorByField", () => {
  it("returns no errors when there are no issues", () => {
    expect(firstErrorByField([])).toEqual({});
  });

  it("keys a nested issue by its top field", () => {
    const issues = [{ path: ["address", "street"], message: "Informe a rua" }];

    expect(firstErrorByField(issues)).toEqual({ address: "Informe a rua" });
  });

  it("keys an issue with an empty path under an empty field", () => {
    const issues = [{ path: [], message: "Confira os dados" }];

    expect(firstErrorByField(issues)).toEqual({ "": "Confira os dados" });
  });

  it("keeps the first message when a field repeats", () => {
    const issues = [
      { path: ["name"], message: "Informe o nome" },
      { path: ["name"], message: "Nome muito longo" },
    ];

    expect(firstErrorByField(issues)).toEqual({ name: "Informe o nome" });
  });

  it("uses the given field and message, dropping issues without a field", () => {
    const issues = [
      { path: ["items", 0, "quantity"], message: "Too small" },
      { path: ["ignored"], message: "Fora do formulário" },
    ];

    const errors = firstErrorByField(issues, {
      fieldOf: (issue) => (issue.path[0] === "ignored" ? null : issue.path.join(".")),
      messageOf: (issue) => `Revise: ${issue.message}`,
    });

    expect(errors).toEqual({ "items.0.quantity": "Revise: Too small" });
  });
});

describe("allErrorsByField", () => {
  it("returns no errors when there are no issues", () => {
    expect(allErrorsByField([])).toEqual({});
  });

  it("keys a nested issue by its top field", () => {
    const issues = [{ path: ["address", "street"], message: "Informe a rua" }];

    expect(allErrorsByField(issues)).toEqual({ address: ["Informe a rua"] });
  });

  it("keys an issue with an empty path under an empty field", () => {
    const issues = [{ path: [], message: "Confira os dados" }];

    expect(allErrorsByField(issues)).toEqual({ "": ["Confira os dados"] });
  });

  it("keeps every message of a repeated field in order", () => {
    const issues = [
      { path: ["email"], message: "Informe o e-mail" },
      { path: ["email"], message: "E-mail inválido" },
    ];

    expect(allErrorsByField(issues)).toEqual({ email: ["Informe o e-mail", "E-mail inválido"] });
  });

  it("drops issues the given field function has no field for", () => {
    const issues = [
      { path: ["role"], message: "Escolha o cargo" },
      { path: ["other"], message: "Fora do formulário" },
    ];

    const errors = allErrorsByField(issues, {
      fieldOf: (issue) => (issue.path[0] === "role" ? "role" : null),
    });

    expect(errors).toEqual({ role: ["Escolha o cargo"] });
  });
});
