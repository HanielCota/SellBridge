import { describe, expect, it } from "vitest";
import { canReportPosted, saleStopNotice } from "./shipping-block";

describe("saleStopNotice", () => {
  it("tells the supplier not to ship a cancelled sale", () => {
    const notice = saleStopNotice("cancelled", "forwarded");

    expect(notice?.title).toBe("Venda cancelada: não envie");
    expect(notice?.description).toContain("passou para Encerrados");
  });

  it("asks the supplier to talk to the reseller about an unpaid sale", () => {
    expect(saleStopNotice("pending", "forwarded")?.title).toBe("Venda não liberada");
  });

  it("keeps the order link's own words for an unpaid sale", () => {
    const notice = saleStopNotice("pending", "forwarded", "link");

    expect(notice?.title).toBe("Pedido sem liberação para envio");
    expect(notice?.description).toContain("Fale com o revendedor");
  });

  it("says nothing about a paid sale", () => {
    expect(saleStopNotice("paid", "forwarded")).toBeNull();
  });

  it("says a parcel that already left comes back as a return, not that it left the queue", () => {
    const notice = saleStopNotice("cancelled", "shipped");

    expect(notice?.title).toBe("Venda cancelada depois do envio");
    expect(notice?.description).toContain("O produto volta para você");
  });

  it("tells the supplier a returned sale's product comes back, not that the sale is not released", () => {
    const notice = saleStopNotice("returned", "delivered");

    expect(notice?.title).toBe("Venda devolvida: o produto volta para você");
    expect(notice?.description).toContain("confira se está tudo certo");
  });

  it("says nothing once the carrier brought the parcel of a returned sale back", () => {
    expect(saleStopNotice("returned", "returned")).toBeNull();
  });

  it("says nothing about a cancelled sale whose parcel was already delivered", () => {
    expect(saleStopNotice("cancelled", "delivered")).toBeNull();
  });

  it("does not point a link-only supplier to a tab it does not have", () => {
    const notice = saleStopNotice("cancelled", "accepted", "link");

    expect(notice?.title).toBe("Venda cancelada: não envie");
    expect(notice?.description).not.toContain("Encerrados");
  });
});

describe("canReportPosted", () => {
  const ready = {
    orderStatus: "paid",
    status: "ready",
    preparationHold: "buyer_cancel_request",
  } as const;

  it("lets a ready parcel be marked as sent while the request to cancel is open", () => {
    expect(canReportPosted(ready)).toBe(true);
  });

  it.each([
    { ...ready, status: "accepted" },
    { ...ready, preparationHold: "payment" as const },
    { ...ready, orderStatus: "cancelled" },
  ])("keeps the parcel stopped: %o", (parcel) => {
    expect(canReportPosted(parcel)).toBe(false);
  });
});
