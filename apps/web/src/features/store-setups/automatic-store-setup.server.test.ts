import type { AutomaticSetupSteps, FillShopeeAttributes } from "./automatic-store-setup.server";
import { TERMS_VERSION } from "@sellbridge/shared/terms";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findReplayedStoreSetup: vi.fn<() => Promise<unknown>>(),
  findPartnerAccount: vi.fn<() => Promise<unknown>>(),
  findPartnerAccountKeyOwner: vi.fn<() => Promise<unknown>>(),
  findLinkedOwner: vi.fn<() => Promise<unknown>>(),
  findPublishAuthorizedAt: vi.fn<() => Promise<Date | null>>(),
  findLatestAcceptedTermsVersion: vi.fn<() => Promise<string | null>>(),
  listConnectedShopeeShops: vi.fn<() => Promise<unknown[]>>(),
  lockAutomaticStoreSetup: vi.fn<() => Promise<void>>(async () => undefined),
  hasRunningAutomaticSetup: vi.fn<() => Promise<boolean>>(),
  resolveDeveloperSupplierChoices: vi.fn<() => Promise<unknown[]>>(),
  addStoreSupplier: vi.fn<() => Promise<void>>(),
  assertStoresSellSupplier: vi.fn<() => Promise<void>>(),
  getSellableProductModel: vi.fn<() => Promise<unknown>>(),
  insertAutomaticStoreSetup: vi.fn<(database: unknown, values: object) => Promise<unknown>>(),
  findPartnerEndpointForSubject: vi.fn<() => Promise<unknown>>(),
  insertPartnerDelivery: vi.fn<(database: unknown, values: object) => Promise<string>>(),
  preparePublications:
    vi.fn<
      (plan: { products: { productId: string }[] }, ...rest: unknown[]) => Promise<unknown[]>
    >(),
  persistPublication:
    vi.fn<
      (
        transaction: unknown,
        tenantId: string,
        storeId: string,
        item: { productId: string },
      ) => Promise<unknown>
    >(),
  enqueueTargets: vi.fn<() => Promise<void>>(),
  checkPickupAddressAfterChange: vi.fn<() => Promise<void>>(),
}));

vi.mock("@sellbridge/database/repositories", () => mocks);
vi.mock("@/lib/server/database", () => ({
  database: { transaction: async (run: (transaction: object) => unknown) => run({}) },
}));
vi.mock("@/lib/server/product-grid-switch", () => ({ productGridEnabled: () => true }));
vi.mock("@/features/listings/publish-listing.server", () => ({
  enqueueTargets: mocks.enqueueTargets,
}));
vi.mock("@/features/stores/pickup-address.server", () => ({
  checkPickupAddressAfterChange: mocks.checkPickupAddressAfterChange,
}));
vi.mock("./store-setup-approval.server", () => ({
  preparePublications: mocks.preparePublications,
  persistPublication: mocks.persistPublication,
}));

const { createAutomaticStoreSetup } = await import("./automatic-store-setup.server");

const PRODUCT_IDS = [
  "00000000-0000-4000-8000-000000000001",
  "00000000-0000-4000-8000-000000000002",
  "00000000-0000-4000-8000-000000000003",
];

const PLAN = {
  subject: "lp_1",
  supplierId: "00000000-0000-4000-8000-0000000000aa",
  products: PRODUCT_IDS.map((productId) => ({
    productId,
    title: "Bolsa de couro",
    description: "Bolsa de couro legítimo",
    priceCents: 9_900,
  })),
};

const NOW = new Date("2026-12-10T07:30:00Z");

const steps = {
  fillAttributes: vi.fn<FillShopeeAttributes>(
    async () => new Map([[PRODUCT_IDS[0] ?? "", [{ attributeId: 1, valueId: 2, text: null }]]]),
  ),
  isValidLogo: vi.fn<() => Promise<boolean>>(async () => true),
  groupLooseProducts: vi.fn<AutomaticSetupSteps["groupLooseProducts"]>(async () => ({
    groups: new Map(),
    followers: new Map(),
  })),
};

const PARTNER = { createdByUserId: "partner-owner" };
const OTHER_PARTNER = { createdByUserId: "other-partner-owner" };

function create(caller = PARTNER) {
  return createAutomaticStoreSetup(
    {
      plan: PLAN,
      developerApiKeyId: "key-1",
      caller,
      keyExpiresAt: new Date("2027-01-01T00:00:00Z"),
      idempotencyKey: "auto-setup:lp_1:connection-1",
      fingerprint: "f",
      now: NOW,
    },
    steps,
  );
}

function choice(productId: string, stock: number) {
  return {
    requestedId: productId,
    product: { id: productId, hasVariations: false, description: "Couro legítimo", stock },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.findReplayedStoreSetup.mockResolvedValue(null);
  mocks.findPartnerAccount.mockResolvedValue({
    outcome: "created",
    organizationId: "org-1",
    ownerConfirmed: true,
  });
  mocks.findPartnerAccountKeyOwner.mockResolvedValue({ keyOwnerUserId: "partner-owner" });
  mocks.findLinkedOwner.mockResolvedValue({ userId: "user-1", organizationId: "org-1" });
  mocks.findPublishAuthorizedAt.mockResolvedValue(NOW);
  mocks.findLatestAcceptedTermsVersion.mockResolvedValue(TERMS_VERSION);
  mocks.listConnectedShopeeShops.mockResolvedValue([{ storeId: "store-1", shopId: "99" }]);
  mocks.hasRunningAutomaticSetup.mockResolvedValue(false);
  mocks.resolveDeveloperSupplierChoices.mockResolvedValue(
    PRODUCT_IDS.map((productId, index) => choice(productId, index === 1 ? 0 : 3)),
  );
  mocks.preparePublications.mockImplementation(async (plan) =>
    plan.products.map(({ productId }) => ({ productId })),
  );
  mocks.persistPublication.mockImplementation(async (_transaction, _tenant, _store, item) => ({
    productId: item.productId,
    listingIds: [`listing-${item.productId}`],
    targetIds: [`target-${item.productId}`],
  }));
  mocks.insertAutomaticStoreSetup.mockImplementation(async (_database, values) => ({
    ...values,
    id: "setup-1",
  }));
  mocks.findPartnerEndpointForSubject.mockResolvedValue({ id: "endpoint-1" });
  mocks.insertPartnerDelivery.mockResolvedValue("event-1");
});

describe("createAutomaticStoreSetup", () => {
  it("returns the stored result when an identical request commits first", async () => {
    mocks.findReplayedStoreSetup
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: "first-setup", plan: PLAN, skippedProductIds: [] });

    await expect(create()).resolves.toMatchObject({ setupId: "first-setup" });
    expect(mocks.lockAutomaticStoreSetup).toHaveBeenCalledWith(expect.any(Object), "org-1");
    expect(mocks.persistPublication).not.toHaveBeenCalled();
    expect(mocks.enqueueTargets).not.toHaveBeenCalled();
  });

  it("treats a student linked by another partner as unknown", async () => {
    await expect(create(OTHER_PARTNER)).rejects.toMatchObject({
      problem: { status: 404, code: "subject_not_found" },
    });
    expect(mocks.insertAutomaticStoreSetup).not.toHaveBeenCalled();
    expect(mocks.persistPublication).not.toHaveBeenCalled();
  });

  it("waits until the owner of a linked account confirms it", async () => {
    mocks.findPartnerAccount.mockResolvedValue({
      outcome: "linked",
      organizationId: "org-1",
      ownerConfirmed: false,
    });

    await expect(create()).rejects.toMatchObject({
      problem: { status: 409, code: "owner_confirmation_required" },
    });
    expect(mocks.insertAutomaticStoreSetup).not.toHaveBeenCalled();
    expect(mocks.persistPublication).not.toHaveBeenCalled();
  });

  it("refuses a student whose accepted terms are not the current ones", async () => {
    mocks.findLatestAcceptedTermsVersion.mockResolvedValue("2020-01-01");

    await expect(create()).rejects.toMatchObject({
      problem: { status: 412, code: "terms_not_accepted" },
    });
    expect(mocks.insertAutomaticStoreSetup).not.toHaveBeenCalled();
    expect(mocks.persistPublication).not.toHaveBeenCalled();
  });

  it("refuses a student who did not authorize the publication", async () => {
    mocks.findPublishAuthorizedAt.mockResolvedValue(null);

    await expect(create()).rejects.toMatchObject({
      problem: { status: 412, code: "publish_authorization_missing" },
    });
  });

  it("refuses when no Shopee shop is connected", async () => {
    mocks.listConnectedShopeeShops.mockResolvedValue([]);

    await expect(create()).rejects.toMatchObject({
      problem: { status: 412, code: "no_connected_shop" },
    });
  });

  it("refuses when two Shopee shops are connected", async () => {
    mocks.listConnectedShopeeShops.mockResolvedValue([{ storeId: "a" }, { storeId: "b" }]);

    await expect(create()).rejects.toMatchObject({
      problem: { status: 409, code: "ambiguous_shop" },
    });
  });

  it("refuses while another automatic setup is running", async () => {
    mocks.hasRunningAutomaticSetup.mockResolvedValue(true);

    await expect(create()).rejects.toMatchObject({
      problem: { status: 409, code: "setup_in_progress" },
    });
  });

  it("refuses when every product is out of stock", async () => {
    mocks.resolveDeveloperSupplierChoices.mockResolvedValue(
      PRODUCT_IDS.map((productId) => choice(productId, 0)),
    );

    await expect(create()).rejects.toMatchObject({
      problem: { status: 422, code: "nothing_to_publish" },
    });
  });

  it("does not change the shop suppliers when publication preparation fails", async () => {
    const failure = new Error("cannot prepare a publication");
    mocks.preparePublications.mockRejectedValueOnce(failure);

    await expect(create()).rejects.toBe(failure);
    expect(mocks.addStoreSupplier).not.toHaveBeenCalled();
    expect(mocks.persistPublication).not.toHaveBeenCalled();
  });

  it("publishes the products in stock and reports the others as skipped", async () => {
    const result = await create();

    expect(result).toEqual({
      setupId: "setup-1",
      status: "queued",
      products: [
        { productId: PRODUCT_IDS[0], status: "queued", code: null },
        { productId: PRODUCT_IDS[1], status: "skipped", code: "no_stock" },
        { productId: PRODUCT_IDS[2], status: "queued", code: null },
      ],
    });
    const [transaction] = mocks.insertAutomaticStoreSetup.mock.calls[0] ?? [];
    expect(mocks.addStoreSupplier).toHaveBeenCalledWith(transaction, {
      tenantId: "org-1",
      storeConnectionId: "store-1",
      supplierId: PLAN.supplierId,
    });
    expect(mocks.assertStoresSellSupplier).toHaveBeenCalledWith(
      transaction,
      "org-1",
      ["store-1"],
      PLAN.supplierId,
    );
    expect(mocks.enqueueTargets).toHaveBeenCalledWith("org-1", [
      `target-${PRODUCT_IDS[0]}`,
      `target-${PRODUCT_IDS[2]}`,
    ]);
    expect(mocks.insertAutomaticStoreSetup).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        storeId: "store-1",
        approvedBy: "user-1",
        skippedProductIds: [PRODUCT_IDS[1]],
      }),
    );
  });

  it("checks the shop's pickup address once the supplier is linked", async () => {
    await create();

    expect(mocks.checkPickupAddressAfterChange).toHaveBeenCalledExactlyOnceWith("store-1", "org-1");
    expect(mocks.checkPickupAddressAfterChange).toHaveBeenCalledAfter(
      mocks.insertAutomaticStoreSetup,
    );
  });

  it("uses the AI answers for the Shopee attributes", async () => {
    await create();

    expect(mocks.preparePublications.mock.calls[0]?.[0]).toMatchObject({
      products: [{ shopeeAttributeAnswers: [{ attributeId: 1, valueId: 2, text: null }] }, {}],
    });
  });

  it("tells Loja Pronta about each skipped product right away", async () => {
    await create();

    expect(mocks.insertPartnerDelivery).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        type: "setup.product_failed",
        data: expect.objectContaining({ productId: PRODUCT_IDS[1], code: "no_stock", total: 2 }),
      }),
    );
  });

  it("still publishes when the attribute filler fails", async () => {
    steps.fillAttributes.mockRejectedValueOnce(new Error("Shopee down"));

    const result = await create();

    expect(result.status).toBe("queued");
  });

  it("answers a repeated request with the setup it already created", async () => {
    mocks.findReplayedStoreSetup.mockResolvedValue({
      id: "setup-1",
      plan: PLAN,
      skippedProductIds: [PRODUCT_IDS[1]],
    });

    const result = await create();

    expect(result.setupId).toBe("setup-1");
    expect(mocks.insertAutomaticStoreSetup).not.toHaveBeenCalled();
  });

  it("publishes loose sizes of one item once and reports it for each planned size", async () => {
    const [first = "", , third = ""] = PRODUCT_IDS;
    const group = {
      leaderId: first,
      title: "Chinelo Slin",
      members: [
        { productId: first, color: "Azul", size: "36" },
        { productId: third, color: "Azul", size: "37" },
      ],
    };
    steps.groupLooseProducts.mockResolvedValueOnce({
      groups: new Map([[first, group]]),
      followers: new Map([[third, first]]),
    });

    const result = await create();

    expect(steps.groupLooseProducts).toHaveBeenCalledWith(PLAN.supplierId, [first, third]);
    const [prepared, , , options] = mocks.preparePublications.mock.calls[0] ?? [];
    expect(prepared?.products.map(({ productId }) => productId)).toEqual([first]);
    expect(options).toMatchObject({ looseGroups: new Map([[first, group]]) });
    expect(result.products).toEqual([
      { productId: first, status: "queued", code: null },
      { productId: PRODUCT_IDS[1], status: "skipped", code: "no_stock" },
      { productId: third, status: "queued", code: null },
    ]);
    expect(mocks.insertAutomaticStoreSetup).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        publications: [
          { productId: first, listingIds: [`listing-${first}`], targetIds: [`target-${first}`] },
          { productId: third, listingIds: [`listing-${first}`], targetIds: [`target-${first}`] },
        ],
      }),
    );
    expect(mocks.enqueueTargets).toHaveBeenCalledWith("org-1", [`target-${first}`]);
  });
});
