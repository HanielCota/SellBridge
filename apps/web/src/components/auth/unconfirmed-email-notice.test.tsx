import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { ConfirmationLinkOutcome } from "@/features/auth/sign-in-error";

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to }: { children: ReactNode; to: string }) => <a href={to}>{children}</a>,
}));
const { UnconfirmedEmailNotice } = await import("./unconfirmed-email-notice");

function render(outcome: ConfirmationLinkOutcome): string {
  return renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <UnconfirmedEmailNotice email="dona@exemplo.com.br" outcome={outcome} />
    </QueryClientProvider>,
  );
}

describe("UnconfirmedEmailNotice", () => {
  it("says a new link went out when the server sent it", () => {
    const html = render("sent");

    expect(html).toContain("Acabamos de mandar um link novo");
    expect(html).toContain("Reenviar em 60 s");
  });

  it("says no link goes out until tomorrow when the address got today's most e-mails", () => {
    const html = render("daily_limit");

    expect(html).toContain("Hoje já mandamos o máximo de e-mails para");
    expect(html).toContain("Amanhã você pode pedir outro");
    expect(html).not.toContain("Acabamos de mandar");
    expect(html).not.toContain("Reenviar e-mail");
  });

  it("says the link could not go out when sending failed", () => {
    const html = render("failed");

    expect(html).toContain("Não conseguimos mandar o link");
    expect(html).not.toContain("Acabamos de mandar");
  });
});
