import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TicketDeadlineStatus, TicketPriorityStatus, TicketStateStatus } from "./ticket-statuses";

const HOUR = 60 * 60_000;

describe("team ticket statuses", () => {
  it("says how late an overdue answer is", () => {
    const markup = renderToStaticMarkup(
      <TicketDeadlineStatus
        status="open"
        priority="high"
        awaitingSince={new Date(Date.now() - 30 * HOUR)}
      />,
    );
    expect(markup).toContain("Atrasado");
  });

  it("shows no deadline once the ticket was answered", () => {
    const markup = renderToStaticMarkup(
      <TicketDeadlineStatus
        status="answered"
        priority="high"
        awaitingSince={new Date(Date.now() - 30 * HOUR)}
      />,
    );
    expect(markup).toBe("");
  });

  it("names the priority outside its column", () => {
    expect(renderToStaticMarkup(<TicketPriorityStatus priority="normal" named />)).toContain(
      "Prioridade normal",
    );
    expect(renderToStaticMarkup(<TicketPriorityStatus priority="urgent" />)).toContain("Urgente");
  });

  it("uses the reseller's words for a supplier conversation", () => {
    const markup = renderToStaticMarkup(
      <TicketStateStatus
        status="open"
        labels={{ open: "Esperando o fornecedor", answered: "Respondida", closed: "Encerrada" }}
      />,
    );
    expect(markup).toContain("Esperando o fornecedor");
  });
});
