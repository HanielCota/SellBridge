import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supplierPanelOrderPath } from "@sellbridge/shared/supplier-order-email";
import { createFileRoute } from "@tanstack/react-router";
import { isLabelMarketplace, LABEL_STATUSES } from "@sellbridge/shared/supplier-order-labels";
import type { FulfillmentStatus, LabelFormat } from "@sellbridge/shared/schemas";
import { supplierLabelButton } from "@/features/fulfillment/supplier-label-button";
import { TypedSaleLabelNotice } from "@/components/fulfillment/split-order-notice";
import { useState } from "react";
import { InlineFormError } from "@/components/form/inline-form-error";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ShipmentPanel } from "@/components/fulfillment/shipment-panel";
import { SupplierPageFrame } from "@/components/fulfillment/supplier-page-frame";
import { ErrorState } from "@/components/feedback/error-state";
import { updateSupplierShipmentFn } from "@/features/fulfillment/fulfillment.functions";
import { supplierShipmentQueryOptions } from "@/features/fulfillment/fulfillment.queries";
import {
  canReportPosted,
  isPreparationStopped,
  type SaleStopNotice,
  saleStopNotice,
} from "@/features/fulfillment/shipping-block";
import { PreparationHoldAlert } from "@/components/supplier-panel/orders/preparation-hold-alert";
import { inviteFromOrderLinkFn } from "@/features/supplier-invite/supplier-invite.functions";
import { errorMessage } from "@/lib/errors";
import { SHARE_IMAGES, shareMeta } from "@/lib/share-meta";

export const Route = createFileRoute("/fornecedor/pedido/$token")({
  head: () => ({
    meta: [
      ...shareMeta({
        title: "Ordem de fornecimento | SellBridge",
        description:
          "Pedido de um revendedor SellBridge para separar e enviar. Abra para ver os itens e o endereço.",
        image: SHARE_IMAGES.symbol,
      }),
      { name: "robots", content: "noindex, nofollow" },
      { name: "referrer", content: "no-referrer" },
    ],
  }),
  component: SupplierOrderPage,
});

const INSTRUCTIONS = "Confirme o recebimento, separe os itens e registre o despacho e o rastreio.";

function OrderHeading({ externalOrderId }: { externalOrderId: string | null }) {
  return (
    <div className="space-y-2">
      {externalOrderId === null ? (
        <h1 className="page-title">Ordem de fornecimento</h1>
      ) : (
        <h1 className="page-title min-w-0">
          Pedido <span className="inline-block max-w-full break-all">{externalOrderId}</span>
        </h1>
      )}
      <p className="page-description">{INSTRUCTIONS}</p>
    </div>
  );
}

/** Same shape as the shipment panel: summary, the print buttons, the fields and the history. */
function ShipmentPanelSkeleton() {
  return (
    <output
      className="block surface-card space-y-4 rounded-3xl bg-card p-5 sm:p-6"
      aria-busy="true"
      aria-label="Carregando ordem"
    >
      <div className="flex items-center justify-between gap-3">
        <Skeleton className="h-5 w-48" />
        <Skeleton className="h-5 w-32" />
      </div>
      <Skeleton className="h-4 w-3/4" />
      <Skeleton className="h-4 w-2/3" />
      <div className="flex flex-wrap gap-2">
        <Skeleton className="h-9 w-56 rounded-full" />
        <Skeleton className="h-9 w-52 rounded-full" />
      </div>
      <Skeleton className="h-10 w-full rounded-xl" />
      <div className="space-y-2 border-t pt-4">
        <Skeleton className="h-4 w-40" />
        <Skeleton className="h-4 w-56" />
      </div>
    </output>
  );
}

function ShippingBlockedAlert({ notice }: { notice: SaleStopNotice | null }) {
  if (notice === null) {
    return null;
  }
  return (
    <Alert variant="destructive">
      <AlertTitle>{notice.title}</AlertTitle>
      <AlertDescription>{notice.description}</AlertDescription>
    </Alert>
  );
}

/** A supplier with its own panel: the link only says where the order is now. */
function OrderInPanel({ externalOrderId }: { externalOrderId: string }) {
  const panelOrder = supplierPanelOrderPath(externalOrderId);
  return (
    <section
      className="surface-card space-y-4 rounded-3xl bg-card p-5 sm:p-6"
      aria-labelledby="moved"
    >
      <h1 id="moved" className="page-title">
        O pedido <span className="inline-block max-w-full break-all">{externalOrderId}</span> está
        no seu painel
      </h1>
      <p className="text-subhead text-muted-foreground">
        Os pedidos agora ficam só no painel do fornecedor. Entre com a sua conta para aceitar,
        separar e registrar o envio.
      </p>
      <Button asChild>
        <a href={panelOrder}>Abrir no painel</a>
      </Button>
    </section>
  );
}

/** Suppliers who only ever used links: the way to their panel, without leaving the order. */
function PanelInviteNotice({ token }: { token: string }) {
  const [isOpening, setIsOpening] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  async function openInvite() {
    setIsOpening(true);
    setFailure(null);
    try {
      const { invitePath } = await inviteFromOrderLinkFn({ data: { token } });
      window.location.assign(invitePath);
    } catch (error) {
      setFailure(errorMessage(error));
      setIsOpening(false);
    }
  }

  return (
    <Alert>
      <AlertTitle>Os pedidos vão ficar só no painel do fornecedor</AlertTitle>
      <AlertDescription className="space-y-3">
        <p>
          Crie seu acesso com o seu e-mail de pedidos para ver todos os pedidos num lugar só. Este
          pedido continua aqui até lá.
        </p>
        <Button variant="outline" disabled={isOpening} onClick={() => void openInvite()}>
          {isOpening ? "Abrindo…" : "Criar meu acesso ao painel"}
        </Button>
        <InlineFormError message={failure} />
      </AlertDescription>
    </Alert>
  );
}

const labelStatuses: readonly FulfillmentStatus[] = LABEL_STATUSES;

/** The marketplace's label, or the reseller's file on a sale typed by hand, while it is open. */
function linkShowsLabel(shipment: {
  manualSale: boolean;
  marketplace: string;
  address: unknown;
  resellerLabelFormat: LabelFormat | null;
}): boolean {
  if (shipment.manualSale) {
    return shipment.resellerLabelFormat !== null && shipment.address !== null;
  }
  return isLabelMarketplace(shipment.marketplace);
}

function LabelForm({
  token,
  shipment,
}: {
  token: string;
  shipment: {
    orderId: string;
    manualSale: boolean;
    resellerLabelFormat: LabelFormat | null;
    labelPrintCount: number;
  };
}) {
  const buttonText = shipment.manualSale
    ? supplierLabelButton(shipment.resellerLabelFormat, shipment.labelPrintCount > 0)
    : "Baixar etiqueta do marketplace";
  return (
    // A form post keeps the token out of the URL, the history and the access logs.
    <form
      method="post"
      action={`/api/pedidos/${shipment.orderId}/etiqueta`}
      target="_blank"
      rel="noopener noreferrer"
    >
      <input type="hidden" name="token" value={token} />
      <Button type="submit" variant="outline">
        {buttonText}
      </Button>
    </form>
  );
}

function SupplierOrderPage() {
  const { token } = Route.useParams();
  const query = useQuery(supplierShipmentQueryOptions(token));
  if (query.isPending) {
    return (
      <SupplierPageFrame>
        <OrderHeading externalOrderId={null} />
        <ShipmentPanelSkeleton />
      </SupplierPageFrame>
    );
  }
  if (query.isError) {
    return (
      <SupplierPageFrame>
        <OrderHeading externalOrderId={null} />
        <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />
      </SupplierPageFrame>
    );
  }
  if (query.data.access === "panel") {
    return (
      <SupplierPageFrame>
        <OrderInPanel externalOrderId={query.data.externalOrderId} />
      </SupplierPageFrame>
    );
  }
  return <LinkedOrder token={token} shipment={query.data.shipment} />;
}

type LinkedShipment = Extract<
  Awaited<
    ReturnType<typeof import("@/features/fulfillment/fulfillment.functions").getSupplierShipmentFn>
  >,
  { access: "link" }
>["shipment"];

function LinkedOrder({ token, shipment }: { token: string; shipment: LinkedShipment }) {
  const client = useQueryClient();
  const blocked = isPreparationStopped(shipment);
  const hold = shipment.preparationHold;
  return (
    <SupplierPageFrame>
      <OrderHeading externalOrderId={shipment.externalOrderId} />
      <PanelInviteNotice token={token} />
      <ShippingBlockedAlert
        notice={saleStopNotice(shipment.orderStatus, shipment.status, "link")}
      />
      {hold !== null && (
        <PreparationHoldAlert hold={hold} parcel={shipment} showAccountLink={false} />
      )}
      {shipment.address !== null && !blocked && labelStatuses.includes(shipment.status) && (
        <TypedSaleLabelNotice shipment={shipment} />
      )}
      <ShipmentPanel
        shipment={shipment}
        externalOrderId={shipment.externalOrderId}
        actsAs="supplier"
        blocked={blocked && !canReportPosted(shipment)}
        onUpdate={async (update) => {
          await updateSupplierShipmentFn({ data: { token, update } });
          await client.invalidateQueries({
            queryKey: supplierShipmentQueryOptions(token).queryKey,
          });
        }}
      >
        {linkShowsLabel(shipment) && !blocked && <LabelForm token={token} shipment={shipment} />}
      </ShipmentPanel>
    </SupplierPageFrame>
  );
}
