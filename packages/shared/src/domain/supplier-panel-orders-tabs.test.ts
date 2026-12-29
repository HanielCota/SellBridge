import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  batchAcceptSchema,
  MAX_BATCH_SHIPMENTS,
  supplierOrdersUrlSearchSchema,
  supplierShipmentsSearchSchema,
  undoOutOfStockSchema,
} from "./supplier-panel-orders-schema.ts";
import {
  isQueueTab,
  SUPPLIER_TAB_STATUSES,
  supplierOrderProblems,
} from "./supplier-panel-orders-tabs.ts";

describe("supplierOrderProblems", () => {
  it("says a parcel that left before the sale was returned comes back, not that it is held", () => {
    expect(
      supplierOrderProblems({
        overdue: false,
        emailFailed: false,
        orderStatus: "returned",
        parcelStatus: "delivered",
        invoiceStopped: false,
      }),
    ).toEqual(["coming_back"]);
  });

  it("keeps a queued parcel of a cancelled sale as a sale not released", () => {
    expect(
      supplierOrderProblems({
        overdue: false,
        emailFailed: false,
        orderStatus: "cancelled",
        parcelStatus: "accepted",
        invoiceStopped: false,
      }),
    ).toEqual(["order_blocked"]);
  });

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

  it("lists a parcel whose buyer asked to cancel as a problem", () => {
    expect(
      supplierOrderProblems({
        overdue: false,
        emailFailed: false,
        orderStatus: "paid",
        invoiceStopped: false,
        preparationHold: "buyer_cancel_request",
      }),
    ).toEqual(["cancel_requested"]);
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

describe("out of stock problem", () => {
  it("flags a parcel short in stock right after a blocked sale would be", () => {
    expect(
      supplierOrderProblems({
        overdue: true,
        emailFailed: false,
        orderStatus: "paid",
        invoiceStopped: false,
        outOfStock: true,
      }),
    ).toEqual(["out_of_stock", "overdue"]);
  });

  it("leaves out of stock out when the sale is not released", () => {
    expect(
      supplierOrderProblems({
        overdue: false,
        emailFailed: false,
        orderStatus: "cancelled",
        invoiceStopped: false,
        outOfStock: true,
      }),
    ).toEqual(["order_blocked"]);
  });
});

describe("tabs", () => {
  it("keeps a parcel waiting for its accept or on the old separating step in the print stage", () => {
    expect(SUPPLIER_TAB_STATUSES.accepted).toEqual(["forwarded", "accepted", "picking"]);
    expect(SUPPLIER_TAB_STATUSES.ready).toEqual(["ready"]);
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
  it("defaults to the first stage (print the label), first page, no search", () => {
    const supplierId = randomUUID();
    expect(supplierShipmentsSearchSchema.parse({ supplierId })).toEqual({
      supplierId,
      tab: "accepted",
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
      tab: "accepted",
      query: undefined,
      period: "all",
      sort: "deadline",
      label: undefined,
      channel: undefined,
      page: 1,
    });
  });

  it("opens the first stage for the old accept and separating addresses", () => {
    for (const tab of ["forwarded", "picking"]) {
      expect(supplierOrdersUrlSearchSchema.parse({ tab }).tab).toBe("accepted");
    }
    expect(supplierOrdersUrlSearchSchema.parse({ tab: "todo" }).tab).toBe("todo");
  });

  it("searches every open order from the label and ready stages", () => {
    for (const tab of ["accepted", "ready"]) {
      expect(supplierOrdersUrlSearchSchema.parse({ tab, query: "Maria" }).tab).toBe("todo");
    }
    expect(supplierOrdersUrlSearchSchema.parse({ query: "Maria" }).tab).toBe("todo");
  });

  it("keeps the stage when the search is empty or the tab has its own search", () => {
    expect(supplierOrdersUrlSearchSchema.parse({ tab: "ready", query: "  " }).tab).toBe("ready");
    for (const tab of ["shipped", "problem", "closed"]) {
      expect(supplierOrdersUrlSearchSchema.parse({ tab, query: "Maria" }).tab).toBe(tab);
    }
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

describe("undoOutOfStockSchema", () => {
  it("accepts a product that was below zero before the mark, so its undo can restore it", () => {
    const input = {
      supplierId: randomUUID(),
      shipmentId: randomUUID(),
      status: "accepted",
      products: [{ productId: randomUUID(), previousStock: -2, newStock: 0 }],
    };

    const parsed = undoOutOfStockSchema.safeParse(input);

    expect(parsed.success).toBe(true);
  });
});
