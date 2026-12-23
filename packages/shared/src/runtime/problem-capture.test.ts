import { describe, expect, it } from "vitest";
import type { ProblemLogEntry } from "./logger.ts";
import { captureProblem, problemAreaOf, problemFingerprint, scrubText } from "./problem-capture.ts";

const OCCURRED_AT = new Date("2026-11-13T14:02:00Z");

function entry(
  level: ProblemLogEntry["level"],
  event: string,
  fields: Record<string, unknown>,
): ProblemLogEntry {
  return { level, event, line: JSON.stringify({ level, event, time: "t", ...fields }) };
}

function claimOpened(claimId: string) {
  return captureProblem(
    entry("warn", "claim.opened", {
      tenantId: "org-1",
      reason: "Reclamação aberta pelo comprador no pedido 2000014428837134",
      problemKey: `claim:${claimId}`,
    }),
    "worker",
    OCCURRED_AT,
  );
}

function foundByCheck(storeConnectionId: string, externalOrderId: string) {
  return captureProblem(
    entry("warn", "order.found_by_check", {
      storeConnectionId,
      reason: `A venda ${externalOrderId} do Mercado Livre não entrou pelo aviso e foi trazida pela conferência periódica.`,
      problemKey: `order-check:${storeConnectionId}`,
    }),
    "worker",
    OCCURRED_AT,
  );
}

describe("problemAreaOf", () => {
  it("files the listing AI under publishing", () => {
    expect(problemAreaOf("listing_ai.provider_out_of_credit", "listing-ai-draft")).toBe(
      "publishing",
    );
  });
});

describe("captureProblem", () => {
  it("keeps the ids of the tenant, store and listing and the error's message", () => {
    const captured = captureProblem(
      entry("error", "listing.persist_after_publish_failed", {
        tenantId: "org-1",
        storeConnectionId: "store-1",
        listingTargetId: "target-1",
        error: { name: "Error", message: "connection reset" },
      }),
      "worker",
      OCCURRED_AT,
    );

    expect(captured).toMatchObject({
      service: "worker",
      area: "publishing",
      message: "connection reset",
      tenantId: "org-1",
      storeConnectionId: "store-1",
      listingTargetId: "target-1",
      occurredAt: OCCURRED_AT,
    });
    expect(captured?.context).not.toHaveProperty("level");
  });

  it("records a publication that failed for good, but not one that will be retried", () => {
    const fields = { tenantId: "org-1", reason: "O Mercado Livre recusou o título" };

    const final = captureProblem(
      entry("warn", "listing.publish_failed", { ...fields, isFinal: true }),
      "worker",
      OCCURRED_AT,
    );
    const retried = captureProblem(
      entry("warn", "listing.publish_failed", { ...fields, isFinal: false }),
      "worker",
      OCCURRED_AT,
    );

    expect(final?.message).toBe("O Mercado Livre recusou o título");
    expect(retried).toBeNull();
  });

  it("records Mercado Livre's refusal of a fee quote, but not of other requests", () => {
    const refusal = { status: 400, error: "bad_request", message: "invalid category", causes: [] };

    const commission = captureProblem(
      entry("warn", "mercado_livre.refused", { ...refusal, path: "/sites/MLB/listing_prices" }),
      "web",
      OCCURRED_AT,
    );
    const shipping = captureProblem(
      entry("warn", "mercado_livre.refused", {
        ...refusal,
        path: "/users/99/shipping_options/free",
      }),
      "web",
      OCCURRED_AT,
    );
    const other = captureProblem(
      entry("warn", "mercado_livre.refused", { ...refusal, path: "/items/MLB1" }),
      "web",
      OCCURRED_AT,
    );

    expect(commission?.context).toMatchObject({ message: "invalid category" });
    expect(shipping?.context).toMatchObject({ message: "invalid category" });
    expect(other).toBeNull();
  });

  it("records a fee quote refusal logged with its query string", () => {
    const refusal = { status: 400, error: "bad_request", message: "invalid category", causes: [] };

    const commission = captureProblem(
      entry("warn", "mercado_livre.refused", {
        ...refusal,
        path: "/sites/MLB/listing_prices?price=120.00&currency_id=BRL&category_id=MLB1055",
      }),
      "web",
      OCCURRED_AT,
    );
    const shipping = captureProblem(
      entry("warn", "mercado_livre.refused", {
        ...refusal,
        path: "/users/99/shipping_options/free?dimensions=10x20x30,500&item_price=120.00",
      }),
      "web",
      OCCURRED_AT,
    );
    const lookalike = captureProblem(
      entry("warn", "mercado_livre.refused", {
        ...refusal,
        path: "/sites/MLB/listing_prices_extra?price=120.00",
      }),
      "web",
      OCCURRED_AT,
    );

    expect(commission?.context).toMatchObject({ message: "invalid category" });
    expect(shipping?.context).toMatchObject({ message: "invalid category" });
    expect(lookalike).toBeNull();
  });

  it("records Mercado Livre's own words when it refuses a store's claims search", () => {
    const refusal = {
      status: 403,
      error: "access_denied",
      message: "access to the requested resource is forbidden",
      causes: [],
    };

    const search = captureProblem(
      entry("warn", "mercado_livre.refused", {
        ...refusal,
        path: "/post-purchase/v1/claims/search",
      }),
      "worker",
      OCCURRED_AT,
    );
    const singleClaim = captureProblem(
      entry("warn", "mercado_livre.refused", { ...refusal, path: "/post-purchase/v1/claims/5" }),
      "worker",
      OCCURRED_AT,
    );

    expect(search?.context).toMatchObject({
      status: 403,
      message: "access to the requested resource is forbidden",
    });
    expect(singleClaim).toBeNull();
  });

  it("records each buyer's claim as its own problem, in the claims area", () => {
    const first = claimOpened("5256749420");
    const second = claimOpened("5256749421");

    expect(first).toMatchObject({
      area: "claims",
      message: "Reclamação aberta pelo comprador no pedido 2000014428837134",
    });
    expect(first?.fingerprint).not.toBe(second?.fingerprint);
  });

  it("records the sales the order check brought in, one row per store, under orders", () => {
    const first = foundByCheck("store-1", "2000014428837134");
    const sameStore = foundByCheck("store-1", "2000014428837135");
    const otherStore = foundByCheck("store-2", "2000014428837136");

    expect(first).toMatchObject({ area: "orders", storeConnectionId: "store-1" });
    expect(sameStore?.fingerprint).toBe(first?.fingerprint);
    expect(otherStore?.fingerprint).not.toBe(first?.fingerprint);
  });

  it.each([
    ["order.auto_forward_gave_up", "orders"],
    ["order.auto_forward_deferred", "orders"],
    ["store.held_event_check_failed", "orders"],
    ["store.order_check_without_access", "orders"],
    ["erp.catalog_read_unconfigured", "invoices"],
    ["erp.catalog_export_unconfigured", "invoices"],
  ] as const)("records %s, a failure its worker ends without throwing, under %s", (event, area) => {
    const captured = captureProblem(
      entry("warn", event, { reason: "Encaminhe o pedido ao fornecedor à mão." }),
      "worker",
      OCCURRED_AT,
    );

    expect(captured).toMatchObject({
      event,
      area,
      message: "Encaminhe o pedido ao fornecedor à mão.",
    });
  });

  it("keeps each order's gave-up forward as its own problem", () => {
    const first = captureProblem(
      entry("warn", "order.auto_forward_gave_up", { problemKey: "auto-forward-gave-up:order-1" }),
      "worker",
      OCCURRED_AT,
    );
    const second = captureProblem(
      entry("warn", "order.auto_forward_gave_up", { problemKey: "auto-forward-gave-up:order-2" }),
      "worker",
      OCCURRED_AT,
    );

    expect(first?.fingerprint).not.toBe(second?.fingerprint);
  });

  it.each([
    ["listing.publication_stalled", "publishing"],
    ["erp.invoice_needs_attention", "invoices"],
    ["reseller_invoice.issue_stopped", "invoices"],
    ["shopee.unexpected_response", "other"],
    ["mercado_livre.unexpected_response", "other"],
    ["tiktok_shop.unexpected_response", "other"],
    ["mercado_livre.fee_quote_failed", "other"],
    ["supplier_panel.mercado_livre_lookup_failed", "orders"],
    ["shipment.tracking_failed", "orders"],
    ["claim.sweep_claim_failed", "claims"],
    ["claim.sweep_store_failed", "claims"],
    ["claim.sweep_store_skipped", "claims"],
    ["asaas.plan_charges_incomplete", "other"],
    ["mercado_pago.payment_refused", "payments"],
    ["mercado_pago.payment_mismatch", "payments"],
    ["asaas.notice_unauthorized", "other"],
    ["billing.notice_unauthorized", "payments"],
  ] as const)("records %s, a failure that leaves someone stuck, under %s", (event, area) => {
    const captured = captureProblem(
      entry("warn", event, { reason: "A nota parou no Bling do fornecedor." }),
      "worker",
      OCCURRED_AT,
    );

    expect(captured).toMatchObject({
      event,
      area,
      message: "A nota parou no Bling do fornecedor.",
    });
  });

  it("records a Shopee variation group that failed for good, but not one that will be retried", () => {
    const fields = {
      tenantId: "org-1",
      reason: "A Shopee ainda não localizou o anúncio anterior.",
    };

    const final = captureProblem(
      entry("warn", "listing.shopee_group_failed", { ...fields, final: true }),
      "worker",
      OCCURRED_AT,
    );
    const retried = captureProblem(
      entry("warn", "listing.shopee_group_failed", { ...fields, final: false }),
      "worker",
      OCCURRED_AT,
    );

    expect(final).toMatchObject({ area: "publishing", message: fields.reason });
    expect(retried).toBeNull();
  });

  it("records a Bling connection that expired, but not a passing outage", () => {
    const expired = captureProblem(
      entry("warn", "erp.token_refresh_failed", { expired: true }),
      "worker",
      OCCURRED_AT,
    );
    const passing = captureProblem(
      entry("warn", "erp.token_refresh_failed", { expired: false }),
      "worker",
      OCCURRED_AT,
    );

    expect(expired).toMatchObject({ area: "invoices" });
    expect(passing).toBeNull();
  });

  it("records a note Shopee did not take, unless the order was cancelled", () => {
    const skipped = captureProblem(
      entry("warn", "shopee.invoice_not_taken", { orderStatus: "READY_TO_SHIP" }),
      "worker",
      OCCURRED_AT,
    );
    const cancelled = captureProblem(
      entry("warn", "shopee.invoice_not_taken", { orderStatus: "CANCELLED" }),
      "worker",
      OCCURRED_AT,
    );

    expect(skipped).toMatchObject({ area: "invoices" });
    expect(cancelled).toBeNull();
  });

  it.each([
    [400, true],
    [422, true],
    [429, false],
    [503, false],
    [undefined, false],
  ] as const)("records an Asaas subscription failure with status %s: %s", (status, recorded) => {
    const captured = captureProblem(
      entry("warn", "billing.asaas_failed", { tenantId: "org-1", status }),
      "web",
      OCCURRED_AT,
    );

    expect(captured !== null).toBe(recorded);
  });

  it("records a plan cancelled at Asaas that our side did not store", () => {
    const captured = captureProblem(
      entry("warn", "billing.cancellation_not_stored", { tenantId: "org-1" }),
      "web",
      OCCURRED_AT,
    );

    expect(captured).not.toBeNull();
  });

  it("records a label that failed on an error of ours, but not an order that is not found", () => {
    const ours = captureProblem(
      entry("warn", "web.label_refused", { status: 400, code: "UNEXPECTED" }),
      "web",
      OCCURRED_AT,
    );
    const refused = captureProblem(
      entry("warn", "web.label_refused", { status: 404, code: "NOT_FOUND" }),
      "web",
      OCCURRED_AT,
    );

    expect(ours).toMatchObject({ area: "orders" });
    expect(refused).toBeNull();
  });

  it("records a label refused by one of our rules with the reason shown, one row per order", () => {
    const reason = "Token da loja expirado. Aguarde a renovação ou reconecte a loja.";
    const first = captureProblem(
      entry("warn", "web.label_refused", {
        status: 409,
        code: "CONFLICT",
        orderId: "order-a",
        problemKey: "order-a",
        reason,
      }),
      "web",
      OCCURRED_AT,
    );
    const second = captureProblem(
      entry("warn", "web.label_refused", {
        status: 409,
        code: "CONFLICT",
        orderId: "order-b",
        problemKey: "order-b",
        reason,
      }),
      "web",
      OCCURRED_AT,
    );

    expect(first).toMatchObject({ area: "orders", message: reason });
    expect(second?.fingerprint).not.toBe(first?.fingerprint);
  });

  it.each(["EXTERNAL_PROVIDER", "EXTERNAL_PROVIDER_AUTH"])(
    "records a label the marketplace refused (%s), except one it only has not released yet",
    (code) => {
      const fields = { status: 400, code, orderId: "order-a", problemKey: "order-a" };
      const reason = "A Shopee não conseguiu gerar a etiqueta deste pedido.";

      const refused = captureProblem(
        entry("warn", "web.label_refused", { ...fields, reason }),
        "web",
        OCCURRED_AT,
      );
      const notReleased = captureProblem(
        entry("warn", "web.label_refused", { ...fields, reason, notReleased: true }),
        "web",
        OCCURRED_AT,
      );

      expect(refused).toMatchObject({ area: "orders", message: reason });
      expect(notReleased).toBeNull();
    },
  );

  it("records each label the batch print refused, with the reason the supplier saw", () => {
    const captured = captureProblem(
      entry("warn", "supplier_panel.label_refused", {
        shipmentId: "shipment-a",
        problemKey: "shipment-a",
        reason: "Reconecte a loja para consultar o envio",
      }),
      "web",
      OCCURRED_AT,
    );

    expect(captured).toMatchObject({
      area: "orders",
      message: "Reconecte a loja para consultar o envio",
    });
  });

  it("records a label still not released after the last automatic check, one row per order", () => {
    const first = captureProblem(
      entry("warn", "web.label_slow", {
        tenantId: "tenant-a",
        problemKey: "order-a",
        reason: "Uma etiqueta da Shopee esperou 10 minutos",
      }),
      "web",
      OCCURRED_AT,
    );
    const second = captureProblem(
      entry("warn", "web.label_slow", {
        tenantId: "tenant-a",
        problemKey: "order-b",
        reason: "Uma etiqueta da Shopee esperou 10 minutos",
      }),
      "web",
      OCCURRED_AT,
    );

    expect(first).toMatchObject({
      area: "orders",
      tenantId: "tenant-a",
      message: "Uma etiqueta da Shopee esperou 10 minutos",
    });
    expect(first?.fingerprint).not.toBe(second?.fingerprint);
  });

  it("records Mercado Pago notices refused for the signature, but not a mismatched id", () => {
    const signature = captureProblem(
      entry("warn", "mercado_pago.webhook_rejected", { reason: "signature" }),
      "web",
      OCCURRED_AT,
    );
    const mismatch = captureProblem(
      entry("warn", "mercado_pago.webhook_rejected", { reason: "data_id_mismatch" }),
      "web",
      OCCURRED_AT,
    );

    expect(signature).toMatchObject({ area: "payments" });
    expect(mismatch).toBeNull();
  });

  it("ignores other warnings", () => {
    const captured = captureProblem(
      entry("warn", "web.server_function_refused", {}),
      "web",
      OCCURRED_AT,
    );

    expect(captured).toBeNull();
  });

  it("ignores a line that is not JSON", () => {
    const captured = captureProblem(
      { level: "error", event: "x", line: "not json" },
      "web",
      OCCURRED_AT,
    );

    expect(captured).toBeNull();
  });

  it("keeps no token, e-mail or CPF, by field name or inside a message", () => {
    const captured = captureProblem(
      entry("error", "store.order_catch_up_not_queued", {
        accessToken: "APP_USR-1234567890123456-111213-abcdefabcdefabcdefabcdef-99887766",
        buyer: { email: "maria@example.com", cpf: "123.456.789-09" },
        note: "Bearer abc.def.ghi para joao@example.com.br, CPF 98765432100",
        error: {
          message: "token APP_USR-1234567890123456-111213-abcdefabcdefabcdefabcdef-1 refused",
        },
        url: "https://api.example.com/orders?access_token=secret-value",
      }),
      "web",
      OCCURRED_AT,
    );

    const stored = JSON.stringify(captured);
    expect(stored).not.toContain("APP_USR");
    expect(stored).not.toContain("maria@example.com");
    expect(stored).not.toContain("joao@example.com.br");
    expect(stored).not.toContain("123.456.789-09");
    expect(stored).not.toContain("98765432100");
    expect(stored).not.toContain("abc.def.ghi");
    expect(stored).not.toContain("secret-value");
    expect(stored).toContain("https://api.example.com/orders?[redacted]");
  });

  it("caps long strings", () => {
    const captured = captureProblem(
      entry("error", "x.failed", { error: { message: "falhou ".repeat(1000) } }),
      "web",
      OCCURRED_AT,
    );

    expect(captured?.message.length).toBeLessThanOrEqual(300);
  });
});

describe("scrubText", () => {
  it("keeps uuids and package versions in a stack", () => {
    const text = "at 3f2a1b4c-1d2e-4f50-8a9b-0c1d2e3f4a5b (drizzle-orm@0.45.4/index.js:10)";

    expect(scrubText(text)).toBe(text);
  });

  it("keeps the marketplace item id support needs to find the listing", () => {
    const text =
      "All the fields cannot be updated because the product 22912345678 status is abnormal";

    expect(scrubText(text)).toBe(text);
  });

  it("still hides a bare CPF that is not an item id", () => {
    expect(scrubText("comprador 98765432100 recusado")).toBe("comprador [redacted] recusado");
  });

  it("keeps a UUID with numeric groups while hiding nearby phones and postal codes", () => {
    const uuid = "abcdef01-1234-4567-8abc-abcdef012345";
    const text = `webhook ${uuid}: ligar para (11) 98765-4321, CEP 01310-100`;

    expect(scrubText(text)).toBe(`webhook ${uuid}: ligar para [redacted], CEP [redacted]`);
  });

  it("hides formatted phone numbers", () => {
    const text = "ligar para (11) 98765-4321, +55 21 3456-7890 ou 98765-4321";

    expect(scrubText(text)).toBe("ligar para [redacted], [redacted] ou [redacted]");
  });

  it("hides a formatted CEP", () => {
    expect(scrubText("entrega no CEP 01310-100 atrasou")).toBe("entrega no CEP [redacted] atrasou");
  });

  it("keeps dates, times and ids that look like numbers", () => {
    const text = "pedido 260612ABC em 2026-12-15T12:30:00Z, item 22912345678";

    expect(scrubText(text)).toBe(text);
  });
});

function duplicatePayment(problemKey: string) {
  return captureProblem(
    entry("error", "mercado_pago.duplicate_payment", {
      reason: "Pagamento em dobro ao fornecedor",
      problemKey,
    }),
    "web",
    OCCURRED_AT,
  );
}

describe("problems settled one by one", () => {
  it("keeps each parcel's duplicate payment on its own row", () => {
    const first = duplicatePayment("0b8f7a6e-1c2d-4e3f-8a9b-7c6d5e4f3a21");
    const second = duplicatePayment("6a1f4d7e-9a43-4b2d-8c3e-4f505f0c9a3e");
    const repeated = duplicatePayment("0b8f7a6e-1c2d-4e3f-8a9b-7c6d5e4f3a21");

    expect(first?.fingerprint).not.toBe(second?.fingerprint);
    expect(repeated?.fingerprint).toBe(first?.fingerprint);
  });
});

describe("problemFingerprint", () => {
  it("groups the same error about different ids and numbers", () => {
    const first = problemFingerprint(
      "worker",
      "e",
      "Order 123 failed for 3f2a1b4c-1d2e-4f50-8a9b-0c1d2e3f4a5b",
    );
    const second = problemFingerprint(
      "worker",
      "e",
      "order 98 failed for 9e8d7c6b-1d2e-4f50-8a9b-0c1d2e3f4a5b",
    );

    expect(first).toBe(second);
  });

  it("tells apart services, events and messages", () => {
    const base = problemFingerprint("worker", "e", "timeout");

    expect(problemFingerprint("web", "e", "timeout")).not.toBe(base);
    expect(problemFingerprint("worker", "f", "timeout")).not.toBe(base);
    expect(problemFingerprint("worker", "e", "refused")).not.toBe(base);
  });
});

describe("problemAreaOf", () => {
  it.each([
    ["listing.sync_failed", null, "sync"],
    ["listing.publish_failed", null, "publishing"],
    ["erp.token_refresh_job_failed", null, "invoices"],
    ["billing.webhook_failed", null, "payments"],
    ["mercado_pago.webhook_failed", null, "payments"],
    ["email.send_failed", null, "email"],
    ["auth.admin_verification_email_failed", null, "email"],
    ["store.order_catch_up_not_queued", null, "orders"],
    ["supplier_panel.batch_label_failed", null, "orders"],
    ["claim.opened", null, "claims"],
    ["order.found_by_check", null, "orders"],
    ["store.order_check_without_access", null, "orders"],
    ["worker.error", "order-check", "orders"],
    ["worker.error", "marketplace-claim-sweep", "claims"],
    ["worker.error", "publish-listing", "publishing"],
    ["worker.error", "webhook-events", "orders"],
    ["worker.error", null, "other"],
    ["web.server_function_error", null, "other"],
  ] as const)("puts %s (queue %s) under %s", (event, queue, area) => {
    expect(problemAreaOf(event, queue)).toBe(area);
  });
});

function capFor(userId: string, tenantId: string) {
  return captureProblem(
    entry("error", "email.recipient_daily_cap_reached", {
      reason: "Este cliente pediu o máximo de e-mails de confirmação de hoje.",
      userId,
      tenantId,
      problemKey: userId,
    }),
    "web",
    OCCURRED_AT,
  );
}

describe("captureProblem with Better Auth ids", () => {
  const accountId = "Xk3mQ9vT2pLw8RzN4bHc7YdF1sGjA6eU";
  const otherAccountId = "Qe7nB2xR9kLp4TzW8mHc3VdJ6sFgY1aN";

  it("links the problem to the account a Better Auth id names", () => {
    const problem = capFor(accountId, otherAccountId);

    expect(problem?.tenantId).toBe(otherAccountId);
  });

  it("keeps each account's case on its own row", () => {
    const first = capFor(accountId, accountId);
    const second = capFor(otherAccountId, otherAccountId);

    expect(first?.fingerprint).not.toBe(second?.fingerprint);
  });

  it("drops a tenant id that is not a record id", () => {
    const problem = capFor(accountId, "dona@exemplo.com.br");

    expect(problem?.tenantId).toBeNull();
  });
});
