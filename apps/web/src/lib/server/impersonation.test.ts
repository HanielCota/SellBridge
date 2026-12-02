import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";

vi.mock("./database.ts", () => ({ database: {} }));
vi.mock("@sellbridge/database/repositories", () => ({
  recordAdminEvent: vi.fn<() => Promise<void>>(),
}));

const {
  assertAllowedWhileImpersonating,
  BLOCKED_WHILE_IMPERSONATING,
  isRecordedImpersonatedCall,
  QUIET_WHILE_IMPERSONATING,
} = await import("./impersonation");
type ImpersonatedCall = import("./impersonation").ImpersonatedCall;
const { IMPERSONATED_ACTION_COPY } = await import("@/features/admin/admin-actions");

const FEATURES = fileURLToPath(new URL("../../features", import.meta.url));

/** Every `export const name = createServerFn(` in the app's feature folders. */
function exportedServerFunctions(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      return exportedServerFunctions(path);
    }
    const source = readFileSync(path, "utf8");
    return [...source.matchAll(/export const (\w+) = createServerFn\(/g)].flatMap((match) =>
      match[1] === undefined ? [] : [match[1]],
    );
  });
}

const asAdmin = (functionName: string, method = "POST"): ImpersonatedCall => ({
  impersonatedBy: "admin-1",
  customerId: "customer-1",
  functionName,
  method,
});
const asCustomer = (functionName: string): ImpersonatedCall => ({
  ...asAdmin(functionName),
  impersonatedBy: null,
});

function refusal(call: ImpersonatedCall): unknown {
  try {
    assertAllowedWhileImpersonating(call);
    return null;
  } catch (error) {
    return error;
  }
}

describe("the bell and supplier conversations during a visit", () => {
  it("keeps the customer's notifications unseen", () => {
    expect(refusal(asAdmin("markNotificationsSeenFn"))).toMatchObject({ code: "FORBIDDEN" });
    expect(refusal(asCustomer("markNotificationsSeenFn"))).toBeNull();
  });

  it("keeps the customer's notifications listed", () => {
    expect(refusal(asAdmin("clearNotificationsFn"))).toMatchObject({ code: "FORBIDDEN" });
    expect(refusal(asCustomer("clearNotificationsFn"))).toBeNull();
  });

  it("leaves finishing a conversation with a store to the supplier", () => {
    expect(refusal(asAdmin("finishMyConversation"))).toMatchObject({ code: "FORBIDDEN" });
    expect(refusal(asCustomer("finishMyConversation"))).toBeNull();
  });

  it("still lets the visit read the bell", () => {
    expect(refusal(asAdmin("getNotifications", "GET"))).toBeNull();
  });
});

describe("what an admin may do inside a customer's account", () => {
  // Open so a support visit can fix the account (an expired store, a plan, the
  // holder's data) instead of asking the customer to do it.
  const allowedDuringVisit = [
    "createApiKeyFn",
    "revokeApiKeyFn",
    "createWebhookEndpointFn",
    "deleteWebhookEndpointFn",
    "setWebhookEndpointEnabledFn",
    "disconnectStoreFn",
    "subscribeBilling",
    "changeBillingPlan",
    "openBillingPayment",
    "changeBillingPaymentMethod",
    "cancelBilling",
    "saveOnboardingHolder",
    "createOwnBrandFn",
    "updateOwnBrandFn",
    "acceptSupplierInviteFn",
    "acceptTermsFn",
    "requestContractCodeFn",
    "signContractFn",
  ];
  // What would speak in the customer's name to support or to a supplier, or clear their bell.
  const stillBlocked = [
    "support.createTicket",
    "rateMyTicket",
    "closeMyTicket",
    "supplierSupport.createConversation",
    "supplierSupport.reply",
    "closeMyConversation",
    "finishMyConversation",
    "markNotificationsSeenFn",
    "clearNotificationsFn",
  ];

  it.each(allowedDuringVisit)("lets the admin run %s", (name) => {
    expect(refusal(asAdmin(name))).toBeNull();
  });

  it.each(allowedDuringVisit)("records %s in the timeline with its own words", (name) => {
    expect(isRecordedImpersonatedCall(asAdmin(name))).toBe(true);
    expect(IMPERSONATED_ACTION_COPY[name]).toEqual(expect.any(String));
  });

  it("still refuses opening a ticket in the customer's name", () => {
    expect(refusal(asAdmin("support.createTicket"))).toMatchObject({
      code: "FORBIDDEN",
      message: "Não é possível abrir um chamado em nome do cliente durante o acesso como cliente",
    });
  });

  it("blocks exactly what speaks in the customer's name", () => {
    expect(Object.keys(BLOCKED_WHILE_IMPERSONATING).toSorted()).toEqual(stillBlocked.toSorted());
  });

  it.each(stillBlocked)("refuses %s with a sentence that says why", (name) => {
    expect(refusal(asAdmin(name))).toMatchObject({
      code: "FORBIDDEN",
      message: expect.stringContaining("durante o acesso como cliente"),
    });
  });

  it.each(stillBlocked)("lets the customer run %s in their own session", (name) => {
    expect(refusal(asCustomer(name))).toBeNull();
  });

  it("lets the admin run the day-to-day work and reads", () => {
    expect(refusal(asAdmin("forwardOrderFn"))).toBeNull();
    // Fixing a supplier's catalog is what the visit is for.
    expect(refusal(asAdmin("supplierPanelSaveDraft"))).toBeNull();
    expect(refusal(asAdmin("updateListingPriceFn"))).toBeNull();
    expect(refusal(asAdmin("listStoreConnectionsFn", "GET"))).toBeNull();
  });

  it("names only server functions that exist, so a rename cannot reopen a block", () => {
    const exported = new Set(exportedServerFunctions(FEATURES));
    const listed = [
      ...Object.keys(BLOCKED_WHILE_IMPERSONATING),
      ...QUIET_WHILE_IMPERSONATING,
      ...Object.keys(IMPERSONATED_ACTION_COPY),
    ];
    expect(listed.length).toBeGreaterThan(0);
    // "area.action" names come from routes outside the server functions (support, profile).
    const serverFunctions = listed.filter((name) => !name.includes("."));
    expect(serverFunctions.filter((name) => !exported.has(name))).toEqual([]);
  });
});

describe("what lands in the customer's timeline", () => {
  it("records an admin's write made as the customer", () => {
    expect(isRecordedImpersonatedCall(asAdmin("forwardOrderFn"))).toBe(true);
  });

  it("leaves out reads, read markers and the customer's own actions", () => {
    expect(isRecordedImpersonatedCall(asAdmin("getOrderPageFn", "GET"))).toBe(false);
    expect(isRecordedImpersonatedCall(asAdmin("markMyTicketRead"))).toBe(false);
    expect(isRecordedImpersonatedCall(asCustomer("forwardOrderFn"))).toBe(false);
  });
});
