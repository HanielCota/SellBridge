import type { StoreCredentials } from "../types.ts";
import type { ShopeeContext } from "./client.ts";
import { downloadDocuments, type LabelRequest, preparedLabel } from "./shipping.ts";

/** v2.logistics.download_shipping_document: at most 50 parcels, all of one carrier. */
const DOWNLOAD_LIMIT = 50;
/** Orders prepared at once: each one is several Shopee calls and a short wait for its document. */
const PREPARE_CONCURRENCY = 5;
const UNNAMED_CARRIER = "Shopee";

export interface ShopeeBatchParcel {
  /** Shopee's order number, as the label was asked for. */
  readonly orderId: string;
  readonly packageId: string;
  /** The code the label's barcode carries; null when Shopee did not say it. */
  readonly trackingNumber: string | null;
}

/** The labels of one carrier in one PDF, in the order of `parcels`. */
export interface ShopeeCarrierLabels {
  readonly carrier: string;
  readonly bytes: Uint8Array<ArrayBuffer>;
  readonly parcels: readonly ShopeeBatchParcel[];
}

export interface ShopeeLabelBatch {
  readonly files: readonly ShopeeCarrierLabels[];
  readonly refused: readonly { orderId: string; error: unknown }[];
}

type Prepared =
  | {
      kind: "ready";
      orderId: string;
      packageId: string;
      carrier: string;
      parcel: LabelRequest["parcel"];
      trackingNumber: string | null;
    }
  | { kind: "refused"; orderId: string; error: unknown };

type ReadyParcel = Extract<Prepared, { kind: "ready" }>;

async function prepare(
  context: ShopeeContext,
  store: StoreCredentials,
  orderId: string,
  renewDocument: boolean,
): Promise<Prepared> {
  try {
    const { order, item, request, trackingNumber } = await preparedLabel(context, store, orderId, {
      renewDocument,
    });
    const carrier = item?.shipping_carrier?.trim() ?? "";
    return {
      kind: "ready",
      orderId,
      packageId: item?.package_number ?? order.order_sn,
      carrier: carrier === "" ? UNNAMED_CARRIER : carrier,
      parcel: request.parcel,
      trackingNumber,
    };
  } catch (error) {
    return { kind: "refused", orderId, error };
  }
}

function chunks<Item>(items: readonly Item[], size: number): Item[][] {
  const result: Item[][] = [];
  for (let start = 0; start < items.length; start += size) {
    result.push(items.slice(start, start + size));
  }
  return result;
}

async function prepareAll(
  context: ShopeeContext,
  store: StoreCredentials,
  orderIds: readonly string[],
  renewDocument: boolean,
): Promise<Prepared[]> {
  const prepared: Prepared[] = [];
  for (const group of chunks(orderIds, PREPARE_CONCURRENCY)) {
    const results = await Promise.all(
      group.map(async (orderId) => await prepare(context, store, orderId, renewDocument)),
    );
    prepared.push(...results);
  }
  return prepared;
}

/** One carrier's ready parcels in PDFs of up to 50; a download Shopee refuses refuses its parcels. */
async function carrierFiles(
  context: ShopeeContext,
  store: StoreCredentials,
  parcels: readonly ReadyParcel[],
): Promise<{ files: ShopeeCarrierLabels[]; refused: { orderId: string; error: unknown }[] }> {
  const files: ShopeeCarrierLabels[] = [];
  const refused: { orderId: string; error: unknown }[] = [];
  for (const group of chunks(parcels, DOWNLOAD_LIMIT)) {
    const [first] = group;
    if (first === undefined) {
      continue;
    }
    try {
      const bytes = await downloadDocuments(
        context,
        store,
        group.map((ready) => ready.parcel),
      );
      files.push({
        carrier: first.carrier,
        bytes,
        parcels: group.map(({ orderId, packageId, trackingNumber }) => ({
          orderId,
          packageId,
          trackingNumber,
        })),
      });
    } catch (error) {
      refused.push(...group.map((ready) => ({ orderId: ready.orderId, error })));
    }
  }
  return { files, refused };
}

/**
 * The labels of several orders of one Shopee shop: each order is arranged and its document made
 * as a single label would be, then the ready ones come in one PDF per carrier, as Shopee prints
 * them. An order that cannot print yet is refused with its reason and never fails the others.
 * A pickup the carrier makes needs the requester to confirm it, so it is refused too.
 */
export async function getShopeeShippingLabels(
  context: ShopeeContext,
  store: StoreCredentials,
  orderIds: readonly string[],
  { renewDocument = false }: { renewDocument?: boolean | undefined } = {},
): Promise<ShopeeLabelBatch> {
  const prepared = await prepareAll(context, store, orderIds, renewDocument);
  const refused = prepared.flatMap((item) =>
    item.kind === "refused" ? [{ orderId: item.orderId, error: item.error }] : [],
  );
  const ready = prepared.filter((item): item is ReadyParcel => item.kind === "ready");
  const byCarrier = new Map<string, ReadyParcel[]>();
  for (const item of ready) {
    const group = byCarrier.get(item.carrier);
    if (group === undefined) {
      byCarrier.set(item.carrier, [item]);
      continue;
    }
    group.push(item);
  }
  const files: ShopeeCarrierLabels[] = [];
  for (const parcels of byCarrier.values()) {
    const carrier = await carrierFiles(context, store, parcels);
    files.push(...carrier.files);
    refused.push(...carrier.refused);
  }
  return { files, refused };
}
