import { describe, expect, it } from "vitest";
import { labelAttemptOf, labelWaitingPage, MAX_LABEL_ATTEMPTS } from "./label-waiting-page";

const ACTION = "/api/pedidos/0b6f7c1e-3f1a-4c55-9a51-6a2f8d2c9e10/etiqueta";

describe("labelWaitingPage", () => {
  it("sends the same request again with the next try counted", () => {
    const form = new URLSearchParams({ solicitar: "revenda", tentativa: "3" });

    const page = labelWaitingPage({ form, action: ACTION });

    expect(page).toContain(`<form method="post" action="${ACTION}">`);
    expect(page).toContain('<input type="hidden" name="solicitar" value="revenda">');
    expect(page).toContain('<input type="hidden" name="tentativa" value="4">');
    expect(page).not.toContain('value="3"');
    expect(page).toContain("form.submit()");
  });

  it("stops asking after the last try and offers to ask Shopee for the label again", () => {
    const form = new URLSearchParams({ tentativa: String(MAX_LABEL_ATTEMPTS) });

    const page = labelWaitingPage({ form, action: ACTION });

    expect(page).toContain("A Shopee está demorando mais que o normal");
    expect(page).toContain("Gerar a etiqueta de novo");
    expect(page).toContain('<input type="hidden" name="tentativa" value="1">');
    expect(page).toContain('<input type="hidden" name="pedir_de_novo" value="1">');
    expect(page).not.toContain("form.submit()");
  });

  it("never repeats a request for a new label in the automatic checks", () => {
    const form = new URLSearchParams({ solicitar: "revenda", tentativa: "1", pedir_de_novo: "1" });

    const page = labelWaitingPage({ form, action: ACTION });

    expect(page).toContain('<input type="hidden" name="tentativa" value="2">');
    expect(page).not.toContain("pedir_de_novo");
  });

  it("escapes the fields it sends again", () => {
    const form = new URLSearchParams({ token: '"><script>alert(1)</script>' });

    const page = labelWaitingPage({ form, action: ACTION });

    expect(page).toContain("&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;");
  });
});

describe("labelAttemptOf", () => {
  it.each([
    ["", 1],
    ["abc", 1],
    ["0", 1],
    ["-4", 1],
    ["7", 7],
    ["999", MAX_LABEL_ATTEMPTS],
  ])("reads the try %j as %i", (value, expected) => {
    expect(labelAttemptOf(new URLSearchParams({ tentativa: value }))).toBe(expected);
  });

  it("counts a first request as the first try", () => {
    expect(labelAttemptOf(new URLSearchParams({ solicitar: "revenda" }))).toBe(1);
  });
});
