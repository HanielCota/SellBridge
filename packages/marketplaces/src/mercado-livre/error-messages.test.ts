import { formatCents } from "@sellbridge/shared/money";
import { describe, expect, it } from "vitest";
import {
  explainMercadoLivreError,
  MERCADO_ENVIOS_OFF_MESSAGE,
  mercadoLivreFixedBy,
  SIZE_CHART_MISSING,
} from "./error-messages.ts";
import { ERROR_FIXTURES } from "./fixtures/errors.ts";

describe("explainMercadoLivreError", () => {
  it("tells the reseller to turn on Mercado Envios when the account has no me2", () => {
    const refusal = {
      message: "user 3878497846 does Not have me2 enabled",
      error: "bad_request",
      status: 400,
      cause: [],
    };

    expect(explainMercadoLivreError(refusal, 400)).toBe(MERCADO_ENVIOS_OFF_MESSAGE);
  });

  it("names the missing required attributes and what to do", () => {
    expect(explainMercadoLivreError(ERROR_FIXTURES.missingRequiredAttributes, 400)).toBe(
      "Falta no cadastro do fornecedor: BRAND, MODEL.",
    );
  });

  it("gives the category's minimum price in reais", () => {
    expect(explainMercadoLivreError(ERROR_FIXTURES.categoryMinimumPrice, 400)).toBe(
      `O Mercado Livre pede preço mínimo de ${formatCents(800)} nesta categoria. ` +
        "Aumente o preço e publique de novo.",
    );
  });

  it("explains pictures under 500 pixels", () => {
    expect(explainMercadoLivreError(ERROR_FIXTURES.smallPictures, 400)).toBe(
      "As fotos do cadastro do fornecedor são pequenas demais (mínimo de 500 pixels de lado).",
    );
  });

  it("asks to retry when Mercado Livre could not download a picture, without sending to support", () => {
    const body = {
      message: "Validation error",
      error: "validation_error",
      status: 400,
      cause: [{ type: "error", code: "item.pictures.unavailable", message: "Picture unavailable" }],
    };

    expect(explainMercadoLivreError(body, 400)).toBe(
      "O Mercado Livre não conseguiu baixar uma das fotos. Clique em Tentar de novo daqui a pouco.",
    );
  });

  it("asks for a more descriptive title", () => {
    expect(explainMercadoLivreError(ERROR_FIXTURES.shortTitle, 400)).toBe(
      "O título é curto demais para o Mercado Livre. " +
        "Inclua mais características do produto no título e publique de novo.",
    );
  });

  it("explains the documentation's example by its one blocking error, skipping warnings", () => {
    expect(explainMercadoLivreError(ERROR_FIXTURES.documentationExample, 400)).toBe(
      "Sua conta do Mercado Livre não está autorizada a vender esta marca nesta categoria. " +
        "Valide a marca no Mercado Livre (Vendas > Preferências de vendas > Validações) e publique de novo.",
    );
  });

  it("joins two blocking errors and leaves the warning out", () => {
    expect(explainMercadoLivreError(ERROR_FIXTURES.twoErrors, 400)).toBe(
      "As fotos do cadastro do fornecedor são pequenas demais (mínimo de 500 pixels de lado). " +
        "Falta no cadastro do fornecedor: GTIN.",
    );
  });

  it("tells the reseller to create a size chart when a fashion item has none", () => {
    expect(explainMercadoLivreError(ERROR_FIXTURES.missingSizeChart, 400)).toBe(SIZE_CHART_MISSING);
    expect(SIZE_CHART_MISSING).toContain("tabela de medidas");
  });

  // Decided on 2026-10-25: the screen speaks only Portuguese; the marketplace's own words go to
  // the log, and the code lets support find them.
  it("answers an unknown code in plain Portuguese, without the code or the marketplace's words", () => {
    expect(explainMercadoLivreError(ERROR_FIXTURES.unknownCode, 400)).toBe(
      "O Mercado Livre não aceitou este anúncio. Já estamos vendo o motivo.",
    );
  });

  it("says the unknown-reason sentence once when two causes are unknown", () => {
    const twice = {
      ...ERROR_FIXTURES.unknownCode,
      cause: [
        { ...ERROR_FIXTURES.unknownCode.cause[0], code: "item.first.new" },
        { ...ERROR_FIXTURES.unknownCode.cause[0], code: "item.second.new" },
      ],
    };
    expect(explainMercadoLivreError(twice, 400)).toBe(
      "O Mercado Livre não aceitou este anúncio. Já estamos vendo o motivo.",
    );
  });

  it("never shows an odd code or the marketplace's message", () => {
    const odd = {
      ...ERROR_FIXTURES.unknownCode,
      cause: [
        { ...ERROR_FIXTURES.unknownCode.cause[0], code: "<b>x</b>", message: "x".repeat(50) },
      ],
    };
    expect(explainMercadoLivreError(odd, 400)).toBe(
      "O Mercado Livre não aceitou este anúncio. Já estamos vendo o motivo.",
    );
  });

  it("says the package weight or a measure is missing and who fixes it", () => {
    expect(explainMercadoLivreError(ERROR_FIXTURES.packageMissing, 400)).toBe(
      "Faltam o peso ou as medidas da caixa no cadastro do fornecedor.",
    );
  });

  it("names the format Mercado Livre takes for the package", () => {
    expect(explainMercadoLivreError(ERROR_FIXTURES.packageWrongFormat, 400)).toBe(
      "O peso ou as medidas da caixa estão num formato errado no cadastro do fornecedor.",
    );
  });

  it("explains package values Mercado Livre finds unrealistic", () => {
    expect(explainMercadoLivreError(ERROR_FIXTURES.packageInvalidValues, 400)).toMatch(
      /^O peso ou as medidas da caixa no cadastro do fornecedor parecem errados/,
    );
  });

  it("tells the reseller the team is checking a category Mercado Livre refused", () => {
    const body = {
      message: "Validation error",
      error: "validation_error",
      status: 400,
      cause: [{ type: "error", code: "item.category_id.invalid", message: "Category not allowed" }],
    };

    expect(explainMercadoLivreError(body, 400)).toBe(
      "O Mercado Livre não aceita este produto na categoria escolhida. Já estamos vendo a categoria certa.",
    );
  });

  it("asks for a plain-text description", () => {
    expect(explainMercadoLivreError(ERROR_FIXTURES.descriptionNotPlainText, 400)).toBe(
      "A descrição tem caracteres que o Mercado Livre não aceita (emojis, HTML ou símbolos especiais). " +
        "Já estamos vendo para deixar só texto.",
    );
  });

  it("says a closed item no longer sells and how to publish it again", () => {
    expect(explainMercadoLivreError(ERROR_FIXTURES.closedItemUpdate, 400)).toBe(
      "Este anúncio foi encerrado ou excluído no Mercado Livre e não vende mais. " +
        "Para vender de novo, clique em Tentar de novo: o SellBridge cria um anúncio novo.",
    );
  });

  it("explains a description refused because the item is not active or paused", () => {
    expect(explainMercadoLivreError(ERROR_FIXTURES.closedItemDescription, 400)).toMatch(
      /^O Mercado Livre só aceita mudanças em anúncios ativos ou pausados/,
    );
  });

  // Seen in production from 2026-12-07 on, every stock and price sync of an item under review.
  const underReviewUpdate = {
    message: "Cannot update item MLB8089223522 [status:under_review, has_bids:false]",
    error: "validation_error",
    status: 400,
    cause: [
      { type: "error", code: "item.price.not_modifiable", message: "price is not modifiable." },
      {
        type: "error",
        code: "field_not_updatable",
        message: "available_quantity is not modifiable.",
      },
    ],
  };

  it("says Mercado Livre is reviewing the item when it refuses an update for that", () => {
    expect(explainMercadoLivreError(underReviewUpdate, 400)).toBe(
      "O Mercado Livre está revisando este anúncio e não aceita mudanças de preço ou estoque até terminar. " +
        "Abra o anúncio no Mercado Livre e veja se ele pede alguma correção. O SellBridge tenta de novo sozinho.",
    );
  });

  it("says once that price and stock cannot change when the item's state is not named", () => {
    const withoutState = { ...underReviewUpdate, message: "Validation error" };

    expect(explainMercadoLivreError(withoutState, 400)).toBe(
      "O Mercado Livre não deixa mudar o preço ou o estoque deste anúncio agora. " +
        "Confira o anúncio no Mercado Livre; o SellBridge tenta de novo sozinho.",
    );
  });

  // Seen in production on 2026-12-02, 16 times on one store.
  it("says a technical sheet value of the supplier is not accepted", () => {
    const body = {
      message: "Validation error",
      error: "validation_error",
      status: 400,
      cause: [{ type: "error", code: "invalid.item.attribute.values", message: "Invalid values" }],
    };

    expect(explainMercadoLivreError(body, 400)).toBe(
      "Um campo da ficha técnica do cadastro do fornecedor tem um valor que o Mercado Livre não aceita nesta categoria.",
    );
    expect(mercadoLivreFixedBy(body)).toBe("supplier");
  });

  it("names the attributes whose values are not accepted when Mercado Livre lists them", () => {
    const body = {
      message: "Validation error",
      error: "validation_error",
      status: 400,
      cause: [
        {
          type: "error",
          code: "invalid.item.attribute.values",
          message: "Attributes [Cor, Tamanho] have invalid values",
        },
      ],
    };

    expect(explainMercadoLivreError(body, 400)).toBe(
      "O Mercado Livre não aceita o valor preenchido no cadastro do fornecedor em: Cor, Tamanho.",
    );
  });

  it("asks to try again, without the status or code, when a refusal has no cause", () => {
    expect(explainMercadoLivreError(ERROR_FIXTURES.withoutCause, 400)).toBe(
      "O Mercado Livre não aceitou. Tente de novo daqui a pouco.",
    );
  });

  it("says Mercado Livre did not answer when it fails on its side", () => {
    expect(explainMercadoLivreError("not json", 502)).toBe(
      "O Mercado Livre não respondeu. Tente de novo daqui a pouco.",
    );
  });
});

describe("mercadoLivreFixedBy", () => {
  it("names the supplier for a refusal of the product's data", () => {
    expect(mercadoLivreFixedBy(ERROR_FIXTURES.packageMissing)).toBe("supplier");
  });

  it("names the title for a title the marketplace refuses", () => {
    expect(mercadoLivreFixedBy(ERROR_FIXTURES.shortTitle)).toBe("title");
  });

  it("names no one for a refusal neither of them can correct", () => {
    expect(mercadoLivreFixedBy(ERROR_FIXTURES.unknownCode)).toBeNull();
  });
});
