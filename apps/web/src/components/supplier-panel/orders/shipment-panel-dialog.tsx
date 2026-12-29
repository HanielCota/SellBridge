import { DangerTriangleIcon } from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";
import type { PreparationHold } from "@sellbridge/shared/receiving-rules";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { LabelFormat } from "@sellbridge/shared/schemas";
import { type ReactNode, useEffect, useRef } from "react";
import { DISPATCHED_FULFILLMENT_STATUSES } from "@sellbridge/shared/schemas";
import {
  hasPrintableLabel,
  ZPL_LABEL_MARKETPLACE,
  isLabelMarketplace,
} from "@sellbridge/shared/supplier-order-labels";
import { ShipmentPanel } from "@/components/fulfillment/shipment-panel";
import { Button } from "@/components/ui/button";
import { MarketplaceMark } from "@/components/stores/marketplace-mark";
import { SupplierPaymentBadgeView } from "@/components/supplier-payments/supplier-payment-badge";
import { shippingMethod } from "@/features/supplier-panel/orders/shipping-methods";
import { ErrorState } from "@/components/feedback/error-state";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import {
  canReportPosted,
  isPreparationStopped,
  type SaleStopNotice,
  saleStopNotice,
} from "@/features/fulfillment/shipping-block";
import { PreparationHoldAlert } from "./preparation-hold-alert";
import { displayBuyerName } from "@/features/orders/buyer-name";
import {
  type ChannelCodeLookup,
  channelCodeLookup,
  channelDispatch,
} from "@/features/supplier-panel/orders/channel-dispatch";
import { channelLabel } from "@/features/supplier-panel/orders/channel-labels";
import { dispatchesFromMarketplace } from "@/features/supplier-panel/orders/marketplace-dispatch";
import { dispatchInvoiceReminder } from "@/features/supplier-panel/orders/dispatch-invoice-reminder";
import { orderSteps } from "@/features/supplier-panel/orders/order-steps";
import { receivableText } from "@/features/supplier-panel/orders/receivable-text";
import { refreshAfterLabel } from "@/features/supplier-panel/orders/label-refresh";
import {
  dispatchTrackingCodeQueryOptions,
  supplierOrdersKey,
  supplierPanelShipmentQueryOptions,
} from "@/features/supplier-panel/orders/orders.queries";
import {
  useMarketplaceDispatch,
  useSupplierShipmentUpdate,
} from "@/features/supplier-panel/orders/use-order-actions";
import { errorMessage } from "@/lib/errors";
import { supplierLabelButton } from "@/features/fulfillment/supplier-label-button";
import { useTabProfileLink } from "@/lib/tab-profile";
import { Link } from "@tanstack/react-router";
import { formatAbsoluteTime } from "@/lib/relative-time";
import { cn } from "@/lib/utils";
import { useNow } from "@/hooks/use-now";
import {
  TypedSaleLabelNotice,
  SplitLabelNotice,
} from "@/components/fulfillment/split-order-notice";
import { LabelFormatMenu } from "./label-format-menu";
import { LabelStatus, PostingDeadlineStatus } from "./order-row-parts";
import { SupplierParcelNotes } from "./supplier-parcel-notes";
import { SupplierParcelTracking } from "./supplier-parcel-tracking";
import { OutOfStockMark } from "./out-of-stock-mark";
import {
  canMarkOutOfStock,
  isMarkedOutOfStock,
} from "@/features/supplier-panel/orders/out-of-stock";

type PanelShipment = Awaited<
  ReturnType<
    typeof import("@/features/supplier-panel/orders/orders.functions").getSupplierPanelShipmentFn
  >
>;

/** "Impressa 2 vezes, a última em 04/11/2026, 09:31": how often the label went out. */
function labelHistory(shipment: PanelShipment): string | null {
  if (shipment.labelPrintCount === 0 || shipment.labelPrintedAt === null) {
    return null;
  }
  const times = shipment.labelPrintCount === 1 ? "1 vez" : `${shipment.labelPrintCount} vezes`;
  return `Impressa ${times}, a última em ${formatAbsoluteTime(shipment.labelPrintedAt)}.`;
}

/** The channel's logo beside its name, as the stores screen shows it. */
function ChannelWithLogo({ marketplace }: { marketplace: string }) {
  return (
    <span className="flex items-center gap-2">
      <MarketplaceMark marketplace={marketplace} className="size-6 rounded-lg" />
      {channelLabel(marketplace)}
    </span>
  );
}

/** Each step the parcel went through with its date and time; the steps ahead say "Ainda não". */
function OrderStepsList({ shipment }: { shipment: PanelShipment }) {
  const steps = orderSteps({
    events: shipment.events,
    labelPrintedAt: shipment.labelPrintedAt,
    hasMarketplaceLabel: shipment.labelState !== null,
    invoice: shipment.invoice,
  });
  return (
    <div className="space-y-2">
      <h3 className="text-footnote text-muted-foreground">Etapas</h3>
      <ol className="space-y-1.5 text-subhead">
        {steps.map((step) => (
          <li key={step.key} className="flex items-center justify-between gap-3">
            <span className="flex items-center gap-2">
              <span
                aria-hidden="true"
                className={cn(
                  "size-2.5 shrink-0 rounded-full",
                  step.at === null ? "border border-muted-foreground" : "bg-emerald-700",
                )}
              />
              <span className={step.at === null ? "text-muted-foreground" : "font-medium"}>
                {step.label}
              </span>
            </span>
            {step.at === null ? (
              <span className="text-footnote text-muted-foreground">Ainda não</span>
            ) : (
              <time
                dateTime={step.at.toISOString()}
                className="text-footnote tabular-nums"
                suppressHydrationWarning
              >
                {formatAbsoluteTime(step.at)}
              </time>
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}

/** Who sold, who bought, through which channel, what the supplier receives, and the label. */
function OrderFacts({ shipment }: { shipment: PanelShipment }) {
  const now = useNow();
  const history = labelHistory(shipment);
  const facts: { term: string; detail: ReactNode }[] = [
    { term: "Canal", detail: <ChannelWithLogo marketplace={shipment.marketplace} /> },
    { term: "Loja do revendedor", detail: shipment.shopName },
    { term: "Cliente", detail: displayBuyerName(shipment.buyerName, shipment.marketplace) },
    {
      term: "Você recebe",
      detail: receivableText(shipment),
    },
  ];
  const method = shippingMethod(shipment.marketplaceLogisticType);
  if (method !== null) {
    facts.push({ term: "Forma de envio", detail: method.long });
  }
  return (
    <div className="space-y-3 rounded-2xl bg-muted/50 p-4">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <SupplierPaymentBadgeView badge={shipment.supplierPayment} />
        {/* A parcel already waiting for the account says so in its own notice below. */}
        {shipment.supplierPayment.kind === "no_account" && shipment.preparationHold === null ? (
          <Link
            to="/fornecedor/painel/recebimentos"
            className="text-footnote underline underline-offset-4"
          >
            Ligue sua conta para receber pelo SellBridge
          </Link>
        ) : null}
      </div>
      <dl className="grid grid-cols-1 gap-x-6 gap-y-2 text-subhead sm:grid-cols-2">
        {facts.map((fact) => (
          <div key={fact.term} className="min-w-0">
            <dt className="text-footnote text-muted-foreground">{fact.term}</dt>
            <dd className="font-medium break-words">{fact.detail}</dd>
          </div>
        ))}
      </dl>
      <PostingDeadlineStatus parcel={shipment} now={now} />
      {shipment.labelState === null ? null : (
        <div className="space-y-1">
          <LabelStatus state={shipment.labelState} printedAt={null} />
          {history === null ? null : (
            <p className="text-footnote text-muted-foreground">{history}</p>
          )}
        </div>
      )}
      <OrderStepsList shipment={shipment} />
    </div>
  );
}

/** After a label request: the open order and the list leave "Etiqueta pendente" on their own. */
function useRefreshAfterLabel(supplierId: string) {
  const queryClient = useQueryClient();
  const cancelRef = useRef<(() => void) | null>(null);
  useEffect(() => () => cancelRef.current?.(), []);
  return () => {
    cancelRef.current?.();
    cancelRef.current = refreshAfterLabel(queryClient, supplierOrdersKey(supplierId));
  };
}

const LABEL_BUTTON_CLASS = "h-auto min-h-9 max-w-full py-1.5 whitespace-normal";

/**
 * Opens the parcel's label (the marketplace's, or the reseller's file) in a new tab, like the supplier link's page does, but from the
 * signed-in panel: the ids go in the form body and the server checks the panel session. The PDF
 * opens there, the browser downloads the ZPL, and an error shows in the tab. A channel with only
 * a PDF label (TikTok Shop) gets a plain button instead of the printer menu.
 */
function ParcelLabelForm({
  supplierId,
  shipment,
}: {
  supplierId: string;
  shipment: PanelShipment;
}) {
  // The reseller's own file has one format; Mercado Livre's label comes in the one asked for.
  const oneFormat = shipment.manualSale || shipment.marketplace !== ZPL_LABEL_MARKETPLACE;
  const withProfile = useTabProfileLink();
  const refreshAfterPrint = useRefreshAfterLabel(supplierId);
  const buttonText = supplierLabelButton(
    shipment.resellerLabelFormat,
    shipment.labelPrintCount > 0,
  );
  const formRef = useRef<HTMLFormElement>(null);
  const formatRef = useRef<HTMLInputElement>(null);
  const print = (format: LabelFormat) => {
    if (formRef.current === null || formatRef.current === null) {
      return;
    }
    formatRef.current.value = format;
    formRef.current.requestSubmit();
  };
  return (
    <form
      ref={formRef}
      method="post"
      action={withProfile(`/api/pedidos/${shipment.orderId}/etiqueta`)}
      target="_blank"
      rel="noopener noreferrer"
      onSubmit={refreshAfterPrint}
    >
      <input type="hidden" name="supplierId" value={supplierId} />
      <input type="hidden" name="shipmentId" value={shipment.id} />
      <input ref={formatRef} type="hidden" name="formato" defaultValue="pdf" />
      {/* Wraps like the panel's other buttons, which the panel styles only as its own children. */}
      {oneFormat ? (
        <Button type="submit" variant="outline" className={LABEL_BUTTON_CLASS}>
          {buttonText}
        </Button>
      ) : (
        <LabelFormatMenu size="default" className={LABEL_BUTTON_CLASS} onChoose={print}>
          {buttonText}
        </LabelFormatMenu>
      )}
    </form>
  );
}

/** Before "Despachar": a note still on its way or stopped, so the parcel leaves with its DANFE. */
function DispatchInvoiceAlert({ shipment }: { shipment: PanelShipment }) {
  const reminder = dispatchInvoiceReminder(shipment.status, shipment.invoice?.status ?? null);
  if (reminder === null) {
    return null;
  }
  return (
    <Alert>
      <Icon icon={DangerTriangleIcon} aria-hidden="true" />
      <AlertTitle>{reminder.title}</AlertTitle>
      <AlertDescription>{reminder.description}</AlertDescription>
    </Alert>
  );
}

/** The reseller's file closes with the parcel, as the buyer's address does. */
function printsLabelHere(shipment: PanelShipment): boolean {
  return hasPrintableLabel(shipment) && (!shipment.manualSale || shipment.address !== null);
}

/** One marketplace label for this parcel alone, from a store connected here. */
function hasChannelLabel(shipment: PanelShipment): boolean {
  return isLabelMarketplace(shipment.marketplace) && !shipment.splitOrder && !shipment.manualSale;
}

/**
 * The code of a parcel about to ship on the marketplace label, read when the parcel holds none.
 * It never stops the panel: while it runs or when it fails, only the field says so.
 */
function useChannelCode(
  supplierId: string,
  shipmentId: string,
  shipment: PanelShipment | undefined,
): ChannelCodeLookup | null {
  const asks =
    shipment !== undefined &&
    shipment.status === "ready" &&
    shipment.trackingCode === null &&
    dispatchesFromMarketplace(shipment) &&
    (!isPreparationStopped(shipment) || canReportPosted(shipment));
  const query = useQuery({
    ...dispatchTrackingCodeQueryOptions(supplierId, shipmentId),
    enabled: asks,
  });
  if (!asks) {
    return null;
  }
  return channelCodeLookup(shipment.marketplace, {
    code: query.data,
    failure: query.isError ? errorMessage(query.error) : null,
  });
}

/** Before dispatch only the marketplace writes the tracking: people type it when shipping. */
function dispatchFromChannel(
  shipment: PanelShipment,
  dispatched: boolean,
  lookup: ChannelCodeLookup | null,
) {
  return channelDispatch({
    lookup,
    marketplace: shipment.marketplace,
    carrier: shipment.carrier,
    trackingCode: shipment.trackingCode,
    dispatched,
    labelFromChannel: hasChannelLabel(shipment),
  });
}

/** The opened parcel: the same shipment panel the supplier link shows, acting as the supplier. */
/** Why the parcel cannot move, or the NF-e reminder before dispatch when it can. */
function StopAlert({
  saleStop,
  hold,
  shipment,
}: {
  saleStop: SaleStopNotice | null;
  hold: PreparationHold | null;
  shipment: PanelShipment;
}) {
  if (saleStop !== null) {
    return (
      <Alert variant="destructive">
        <AlertTitle>{saleStop.title}</AlertTitle>
        <AlertDescription>{saleStop.description}</AlertDescription>
      </Alert>
    );
  }
  if (hold !== null) {
    return <PreparationHoldAlert hold={hold} parcel={shipment} showAccountLink />;
  }
  return <DispatchInvoiceAlert shipment={shipment} />;
}

function StockMark({
  supplierId,
  shipmentId,
  shipment,
}: {
  supplierId: string;
  shipmentId: string;
  shipment: PanelShipment;
}) {
  if (canMarkOutOfStock(shipment.status)) {
    return (
      <OutOfStockMark
        supplierId={supplierId}
        shipmentId={shipmentId}
        status={shipment.status}
        marked={isMarkedOutOfStock(shipment.events)}
        items={shipment.items.map((item) => ({
          ...item,
          imageUrl: shipment.itemProducts[item.orderItemId]?.imageUrl ?? null,
          followsErp: shipment.itemProducts[item.orderItemId]?.followsErp ?? false,
        }))}
      />
    );
  }
  return null;
}

/** What the supplier must know of the parcel's label besides the print button. */
function OtherLabelNotice({ shipment, waiting }: { shipment: PanelShipment; waiting: boolean }) {
  return (
    <>
      {shipment.splitOrder && !shipment.manualSale ? <SplitLabelNotice /> : null}
      {waiting ? <TypedSaleLabelNotice shipment={shipment} /> : null}
    </>
  );
}

function PanelBody({ supplierId, shipmentId }: { supplierId: string; shipmentId: string }) {
  const query = useQuery(supplierPanelShipmentQueryOptions(supplierId, shipmentId));
  const onUpdate = useSupplierShipmentUpdate(supplierId);
  const dispatch = useMarketplaceDispatch(supplierId, shipmentId);
  const channelCode = useChannelCode(supplierId, shipmentId, query.data);
  if (query.isPending) {
    return (
      <output className="block space-y-3" aria-busy="true" aria-label="Carregando pedido">
        <Skeleton className="h-5 w-48" />
        <Skeleton className="h-40 w-full rounded-2xl" />
      </output>
    );
  }
  if (query.isError) {
    return <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />;
  }
  const saleStop = saleStopNotice(query.data.orderStatus, query.data.status);
  const hold = query.data.preparationHold;
  const blocked = isPreparationStopped(query.data);
  const tracked = DISPATCHED_FULFILLMENT_STATUSES.includes(query.data.status);
  const fromChannel = dispatchFromChannel(query.data, tracked, channelCode);
  return (
    <div className="space-y-4">
      <OrderFacts shipment={query.data} />
      <SupplierParcelNotes
        supplierId={supplierId}
        shipmentId={shipmentId}
        orderId={query.data.orderId}
        invoice={query.data.invoice}
        saleInvoice={query.data.saleInvoice}
        resellerNote={query.data.resellerNote}
      />
      <StopAlert saleStop={saleStop} hold={hold} shipment={query.data} />
      <OtherLabelNotice shipment={query.data} waiting={!tracked && !blocked} />
      {tracked ? <SupplierParcelTracking supplierId={supplierId} shipmentId={shipmentId} /> : null}
      <ShipmentPanel
        shipment={{ ...query.data, ...fromChannel }}
        externalOrderId={query.data.externalOrderId}
        actsAs="supplier"
        blocked={blocked && !canReportPosted(query.data)}
        showHistory={!tracked}
        onUpdate={onUpdate}
        marketplaceDispatch={dispatchesFromMarketplace(query.data) ? dispatch : null}
      >
        {blocked || !printsLabelHere(query.data) ? null : (
          <ParcelLabelForm supplierId={supplierId} shipment={query.data} />
        )}
      </ShipmentPanel>
      {saleStop === null ? (
        <StockMark supplierId={supplierId} shipmentId={shipmentId} shipment={query.data} />
      ) : null}
    </div>
  );
}

export function ShipmentPanelDialog({
  supplierId,
  opened,
  onClose,
}: {
  supplierId: string;
  opened: { id: string; externalOrderId: string } | null;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  return (
    <Dialog
      open={opened !== null}
      onOpenChange={(open) => {
        if (open) {
          return;
        }
        // Opening read the store's messages: the row and the bell drop their "Mensagem nova".
        void queryClient.invalidateQueries({
          queryKey: [...supplierOrdersKey(supplierId), "list"],
        });
        void queryClient.invalidateQueries({ queryKey: ["notifications"] });
        onClose();
      }}
    >
      <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Pedido {opened?.externalOrderId}</DialogTitle>
          {/* Read by screen readers only: the panel below says the rest. */}
          <DialogDescription className="sr-only">Etapas, ocorrências e rastreio.</DialogDescription>
        </DialogHeader>
        {opened === null ? null : (
          <PanelBody key={opened.id} supplierId={supplierId} shipmentId={opened.id} />
        )}
      </DialogContent>
    </Dialog>
  );
}
