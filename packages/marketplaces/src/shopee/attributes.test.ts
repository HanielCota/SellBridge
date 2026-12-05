import { describe, expect, it } from "vitest";
import { attributeQuestions, type CategoryAttributes, isElectronicCategory } from "./attributes.ts";

const RADIO_FREQUENCY = {
  attribute_id: 41,
  name: "Contains Bluetooth, Wi-Fi and/or Radio Frequency Technology?",
  mandatory: true,
  attribute_info: { input_type: 1 },
  attribute_value_list: [
    { value_id: 501, name: "Sim" },
    { value_id: 502, name: "Não" },
  ],
};
const MATERIAL = {
  attribute_id: 52,
  name: "Material",
  mandatory: true,
  attribute_info: { input_type: 2 },
  attribute_value_list: [],
};

function category(tree: CategoryAttributes["attribute_tree"]): CategoryAttributes {
  return { category_id: 100_021, attribute_tree: tree };
}

describe("isElectronicCategory", () => {
  it.each([
    [["Fones de Ouvido", "Áudio"]],
    [["Smartphones", "Celulares e Dispositivos"]],
    [["Relógios Inteligentes", "Acessórios"]],
    [["Liquidificadores", "Eletroportáteis"]],
  ])("treats %j as electronics", (path) => {
    expect(isElectronicCategory(path)).toBe(true);
  });

  it.each([[["Vestidos", "Roupas Femininas"]], [["Luminárias", "Casa e Construção"]], [[]]])(
    "does not treat %j as electronics",
    (path) => {
      expect(isElectronicCategory(path)).toBe(false);
    },
  );
});

describe("attributeQuestions", () => {
  it("leaves out an attribute the product sheet already answers", () => {
    const questions = attributeQuestions(category([RADIO_FREQUENCY]), {
      sheet: { "Contains Bluetooth, Wi-Fi and/or Radio Frequency Technology?": "Não" },
      answers: [],
      categoryPath: ["Fones de Ouvido", "Áudio"],
    });

    expect(questions).toEqual([]);
  });

  it("marks the reseller's earlier answer", () => {
    const questions = attributeQuestions(category([RADIO_FREQUENCY]), {
      sheet: {},
      answers: [{ attributeId: 41, valueId: 501, text: null }],
      categoryPath: ["Fones de Ouvido", "Áudio"],
    });

    expect(questions).toMatchObject([{ attributeId: 41, suggestedValueId: 501 }]);
  });

  it("asks a typed attribute with no options as text", () => {
    const questions = attributeQuestions(category([MATERIAL]), {
      sheet: {},
      answers: [{ attributeId: 52, valueId: null, text: "Algodão" }],
      categoryPath: ["Luminárias", "Casa e Construção"],
    });

    expect(questions).toEqual([
      {
        attributeId: 52,
        label: "Material",
        kind: "text",
        options: [],
        suggestedValueId: null,
        suggestedText: "Algodão",
      },
    ]);
  });

  it("leaves out an attribute that takes neither an option nor a typed value", () => {
    const unaskable = { ...MATERIAL, attribute_info: { input_type: 1 } };

    const questions = attributeQuestions(category([unaskable]), {
      sheet: {},
      answers: [],
      categoryPath: [],
    });

    expect(questions).toEqual([]);
  });

  it("does not ask optional attributes", () => {
    const optional = { ...RADIO_FREQUENCY, mandatory: false };

    const questions = attributeQuestions(category([optional]), {
      sheet: {},
      answers: [],
      categoryPath: [],
    });

    expect(questions).toEqual([]);
  });
});
