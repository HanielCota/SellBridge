import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { UnconfirmedEmailCard } from "./unconfirmed-email-card";

function renderCard(email: string): string {
  return renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <UnconfirmedEmailCard email={email} />
    </QueryClientProvider>,
  );
}

// Regression (28/11/2026): an account with a store and an unconfirmed e-mail had no way to ask
// for a new link anywhere in the panel.
describe("UnconfirmedEmailCard", () => {
  it("offers a new link to the account's e-mail", () => {
    const markup = renderCard("loja@exemplo.com.br");

    expect(markup).toContain("Falta confirmar seu e-mail");
    expect(markup).toContain("loja@exemplo.com.br");
    expect(markup).toContain("Reenviar link");
  });

  it("tells how long each link works", () => {
    expect(renderCard("loja@exemplo.com.br")).toContain("Ele vale por 24 horas.");
  });
});
