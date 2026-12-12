import {
  type ConfirmedPickup,
  getMercadoLivreLabel,
  getMercadoLivreLabels,
  getShopeeShippingLabel,
  getShopeeShippingLabels,
  getTikTokShopShippingLabel,
  type StoreCredentials,
} from "@sellbridge/marketplaces";
import type { LabelFormat } from "@sellbridge/shared/schemas";
import { conflictError } from "@sellbridge/shared/errors";
import { type BATCH_LABEL_MARKETPLACES } from "@sellbridge/shared/supplier-order-labels";
import {
  mercadoLivreApiConfig,
  shopeeApiConfig,
  tiktokShopApiConfig,
} from "@/lib/server/marketplaces";
import { type LabelAccess } from "./label-access.server";

/** One order's label file, with the marketplace's shipment (or package) and order numbers. */
export interface OrderLabel {
  file: { format: LabelFormat; bytes: Uint8Array<ArrayBuffer> };
  shipmentId: string;
  externalOrderId: string;
  /** The tracking code the label's barcode carries, when the marketplace says it. */
  trackingNumber: string | null;
}

/** A label emitted in a batch, in this system's order id. */
export interface BatchPrintedLabel {
  orderId: string;
  shipmentId: string;
  trackingNumber: string | null;
}

/** How a label is asked for: its format, and whether a Shopee one may be generated now. */
export interface LabelAsk {
  readonly format: LabelFormat;
  readonly allowGeneration: boolean;
  /** The Shopee pickup the requester confirmed (`shopeePickupStep`). */
  readonly pickup?: ConfirmedPickup | undefined;
  /** Ask Shopee for a new label document over one it left processing. */
  readonly renewDocument?: boolean;
}

/** One file of a store's batch: all its labels, or one carrier's for Shopee. */
export interface StoreLabelFile {
  /** Shopee prints together only the labels of one carrier; null for Mercado Livre. */
  carrier: string | null;
  format: LabelFormat;
  bytes: Uint8Array<ArrayBuffer>;
  labelCount: number;
}

/** What a batch of one store's labels gave, in this system's order ids. */
export interface StoreLabelBatch {
  files: StoreLabelFile[];
  printed: BatchPrintedLabel[];
  refused: { orderId: string; error: unknown }[];
}

/** How a batch of labels is asked for. */
export interface BatchLabelAsk {
  readonly format: LabelFormat;
  /** Ask Shopee for new documents over the ones it left processing. */
  readonly renewDocument: boolean;
}

async function mercadoLivreBatch(
  store: StoreCredentials,
  externalOrderIds: readonly string[],
  format: LabelFormat,
): Promise<StoreLabelBatch> {
  const batch = await getMercadoLivreLabels(mercadoLivreApiConfig, store, externalOrderIds, format);
  const files =
    batch.file === null ? [] : [{ carrier: null, ...batch.file, labelCount: batch.printed.length }];
  const printed = batch.printed.map((label) => ({ ...label, trackingNumber: null }));
  return { files, printed, refused: batch.refused };
}

async function shopeeBatch(
  store: StoreCredentials,
  externalOrderIds: readonly string[],
  ask: BatchLabelAsk,
): Promise<StoreLabelBatch> {
  if (ask.format !== "pdf") {
    const error = conflictError(
      "A Shopee entrega a etiqueta só em PDF. Para imprimir esta, escolha a impressora comum.",
    );
    return {
      files: [],
      printed: [],
      refused: externalOrderIds.map((orderId) => ({ orderId, error })),
    };
  }
  const batch = await getShopeeShippingLabels(shopeeApiConfig, store, externalOrderIds, {
    renewDocument: ask.renewDocument,
  });
  return {
    files: batch.files.map((file) => ({
      carrier: file.carrier,
      format: "pdf",
      bytes: file.bytes,
      labelCount: file.parcels.length,
    })),
    printed: batch.files.flatMap((file) =>
      file.parcels.map((parcel) => ({
        orderId: parcel.orderId,
        shipmentId: parcel.packageId,
        trackingNumber: parcel.trackingNumber,
      })),
    ),
    refused: [...batch.refused],
  };
}

type LabelProvider = (access: LabelAccess, ask: LabelAsk) => Promise<OrderLabel>;

function requirePdf(ask: LabelAsk) {
  if (ask.format !== "pdf")
    throw conflictError("Escolha a impressora comum para emitir a etiqueta em PDF.");
}

export const labelProviders: Record<LabelAccess["marketplace"], LabelProvider> = {
  async mercado_livre(access, ask) {
    const label = await getMercadoLivreLabel(
      mercadoLivreApiConfig,
      access.store,
      access.externalOrderId,
      ask.format,
    );
    return { ...label, externalOrderId: access.externalOrderId, trackingNumber: null };
  },
  async shopee(access, ask) {
    if (!ask.allowGeneration)
      throw conflictError("Gere a etiqueta da Shopee pelo botão da página do pedido.");
    requirePdf(ask);
    const label = await getShopeeShippingLabel(
      shopeeApiConfig,
      access.store,
      access.externalOrderId,
      { pickup: ask.pickup, renewDocument: ask.renewDocument },
    );
    return {
      file: { format: "pdf", bytes: label.bytes },
      shipmentId: label.packageId,
      externalOrderId: access.externalOrderId,
      trackingNumber: label.trackingNumber,
    };
  },
  async tiktok_shop(access, ask) {
    requirePdf(ask);
    const label = await getTikTokShopShippingLabel(
      tiktokShopApiConfig,
      access.store,
      access.externalOrderId,
    );
    return {
      file: { format: "pdf", bytes: label.bytes },
      shipmentId: label.packageId,
      externalOrderId: access.externalOrderId,
      trackingNumber: null,
    };
  },
};

export const batchProviders: Record<(typeof BATCH_LABEL_MARKETPLACES)[number], typeof shopeeBatch> =
  {
    shopee: shopeeBatch,
    mercado_livre: (store, ids, ask) => mercadoLivreBatch(store, ids, ask.format),
  };
