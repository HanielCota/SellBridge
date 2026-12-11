import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  batchAcceptSchema,
  MAX_BATCH_SHIPMENTS,
  supplierOrdersUrlSearchSchema,
  supplierShipmentsSearchSchema,
} from "./supplier-panel-orders-schema.ts";
import {
  isQueueTab,
  SUPPLIER_TAB_STATUSES,
  supplierOrderProblems,
} from "./supplier-panel-orders-tabs.ts";

describe("supplierOrderProblems", () => {
  it("lists every problem, the blocked sale first", () => {
    expect(
      supplierOrderProblems({
        overdue: true,
        emailFailed: true,
        orderStatus: "cancelled",
        invoiceStopped: false,
      }),
    ).toEqual(["order_blocked", "overdue", "email_failed"]);
  });

  it("finds nothing on a paid order on time", () => {
    expect(
      supplierOrderProblems({
        overdue: false,
        emailFailed: false,
        orderStatus: "paid",
        invoiceStopped: false,
      }),
    ).toEqual([]);
  });

  it("flags a stopped note after the deadline and before the e-mail", () => {
    expect(
      supplierOrderProblems({
        overdue: true,
        emailFailed: true,
        orderStatus: "paid",
        invoiceStopped: true,
      }),
    ).toEqual(["overdue", "invoice_stopped", "email_failed"]);
  });

  it("asks for the receiving account right after a blocked sale", () => {
    expect(
      supplierOrderProblems({
        overdue: true,
        emailFailed: false,
        orderStatus: "paid",
        invoiceStopped: false,
        preparationHold: "receiving_account",
      }),
    ).toEqual(["receiving_account", "overdue"]);
  });

  it("does not call a parcel waiting for the reseller's payment a supplier problem", () => {
    expect(
      supplierOrderProblems({
        overdue: false,
        emailFailed: false,
        orderStatus: "paid",
        invoiceStopped: false,
        preparationHold: "payment",
      }),
    ).toEqual([]);
  });

  it("leaves a stopped note out when the sale is not released", () => {
    expect(
      supplierOrderProblems({
        overdue: false,
        emailFailed: false,
        orderStatus: "cancelled",
        invoiceStopped: true,
      }),
    ).toEqual(["order_blocked"]);
  });
});

describe("tabs", () => {
  it.each(["accepted", "ready"] as const)("searches all open parcels from the %s tab", (tab) => {
    const query = "Pedido 123";
    expect(supplierOrdersUrlSearchSchema.parse({ tab, query })).toMatchObject({
      tab: "todo",
      query,
    });
    expect(supplierOrdersUrlSearchSchema.parse({ tab, query: " " }).tab).toBe(tab);
  });

  it("keeps text search in the selected history tab", () => {
    expect(supplierOrdersUrlSearchSchema.parse({ tab: "shipped", query: "Pedido 123" }).tab).toBe(
      "shipped",
    );
  });

  it("sorts the queue tabs by deadline and the history tabs by change", () => {
    expect(isQueueTab("todo")).toBe(true);
    expect(isQueueTab("problem")).toBe(true);
    expect(isQueueTab("shipped")).toBe(false);
    expect(isQueueTab("closed")).toBe(false);
  });

  it("keeps shipped parcels out of the supplier's to-do list", () => {
    expect(SUPPLIER_TAB_STATUSES.todo).not.toContain("shipped");
    expect(SUPPLIER_TAB_STATUSES.closed).toContain("delivered");
  });
});

describe("supplierShipmentsSearchSchema", () => {
  it("defaults to the to-do tab, first page, no search", () => {
    const supplierId = randomUUID();
    expect(supplierShipmentsSearchSchema.parse({ supplierId })).toEqual({
      supplierId,
      tab: "todo",
      query: "",
      period: "all",
      sort: "deadline",
      page: 1,
    });
  });

  it("refuses a supplier id that is not a uuid", () => {
    expect(supplierShipmentsSearchSchema.safeParse({ supplierId: "1 or 1=1" }).success).toBe(false);
  });
});

describe("batchAcceptSchema", () => {
  const supplierId = randomUUID();

  it("refuses an empty, repeated or oversized selection", () => {
    const id = randomUUID();
    expect(batchAcceptSchema.safeParse({ supplierId, shipmentIds: [] }).success).toBe(false);
    expect(batchAcceptSchema.safeParse({ supplierId, shipmentIds: [id, id] }).success).toBe(false);
    const tooMany = Array.from({ length: MAX_BATCH_SHIPMENTS + 1 }, () => randomUUID());
    expect(batchAcceptSchema.safeParse({ supplierId, shipmentIds: tooMany }).success).toBe(false);
  });

  it("accepts distinct shipment ids", () => {
    const shipmentIds = [randomUUID(), randomUUID()];
    expect(batchAcceptSchema.parse({ supplierId, shipmentIds }).shipmentIds).toEqual(shipmentIds);
  });
});

describe("supplierOrdersUrlSearchSchema", () => {
  it("falls back on a tampered address instead of failing the page", () => {
    expect(
      supplierOrdersUrlSearchSchema.parse({
        tab: "nope",
        page: "-3",
        label: "x",
        channel: "y",
        sort: "z",
      }),
    ).toEqual({
      tab: "todo",
      query: undefined,
      period: "all",
      label: undefined,
      channel: undefined,
      sort: "deadline",
      page: 1,
    });
  });

  it("keeps the reseller and the payment filter from the address", () => {
    const search = supplierOrdersUrlSearchSchema.parse({ reseller: "org_abc", payment: "unpaid" });

    expect(search.reseller).toBe("org_abc");
    expect(search.payment).toBe("unpaid");
  });

  it("drops an unknown payment filter and a blank reseller", () => {
    const search = supplierOrdersUrlSearchSchema.parse({ reseller: "  ", payment: "maybe" });

    expect(search.reseller).toBeUndefined();
    expect(search.payment).toBeUndefined();
  });
});
