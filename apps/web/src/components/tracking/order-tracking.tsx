import { DeliveryIcon } from "@/components/icons/solar";
import { useRef, useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { EmptyState } from "@/components/feedback/empty-state";
import { ErrorState } from "@/components/feedback/error-state";
import { Field } from "@/components/fulfillment/shipment-field";
import { ShipmentDelayNote } from "@/components/fulfillment/shipment-delay-note";
import { SECONDARY_ROW_ACTION } from "@/components/data/row-action";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { trackingLine } from "@/features/fulfillment/tracking-line";
import {
  CORREIOS_CODE_EXAMPLE,
  TRACKING_QUERY_MAX_LENGTH,
  trackingQuerySchema,
} from "@/features/tracking/carrier-tracking";
import {
  orderTrackingQueryOptions,
  parcelsInTransitQueryOptions,
  trackingSearchQueryOptions,
} from "@/features/tracking/order-tracking.queries";
import type { TrackingSearchResult } from "@/features/tracking/tracking-views";
import { showsOpenedOrder } from "@/features/tracking/opened-order";
import { errorMessage } from "@/lib/errors";
import { BuyerLinkButton } from "./buyer-link-button";
import { ManualTracking, TrackingParcel } from "./tracking-parcel";

const INVALID_CODE_MESSAGE = `Confira: código como ${CORREIOS_CODE_EXAMPLE} ou pedido só com números.`;

/**
 * Runs a search from the box. A text that is neither a code nor an order number comes back as the
 * field's own message (only the server knows the reseller's codes from other carriers), and any
 * message in the field takes the old result off the screen, so two messages never show at once.
 */
function useTrackingSearch(onTrackOrder: (orderId: string | undefined) => void) {
  const queryClient = useQueryClient();
  const [searched, setSearched] = useState<string | null>(null);
  const [looking, setLooking] = useState(false);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const showFieldError = (message: string) => {
    onTrackOrder(undefined);
    setSearched(null);
    setFieldError(message);
  };
  const search = async (query: string) => {
    onTrackOrder(undefined);
    setSearched(null);
    setFieldError(null);
    setLooking(true);
    try {
      // Always fresh: the same text again is a "look again", the carrier may have scanned since.
      const result = await queryClient.fetchQuery({
        ...trackingSearchQueryOptions(query),
        staleTime: 0,
      });
      if (result.kind === "invalid_code") {
        setFieldError(INVALID_CODE_MESSAGE);
        return;
      }
      setSearched(query);
    } catch {
      // The result block reads the same query and shows the error with "Tentar de novo".
      setSearched(query);
    } finally {
      setLooking(false);
    }
  };
  return {
    searched,
    looking,
    fieldError,
    search,
    showFieldError,
    clearSearch: () => setSearched(null),
    clearFieldError: () => setFieldError(null),
  };
}

/**
 * The Pedidos "Rastreio" tab: one box for a tracking code or an order number, the result with
 * its explanation, and the orders on their way to tap instead of typing.
 */
export function OrderTracking({
  trackOrder,
  onTrackOrder,
}: {
  trackOrder: string | undefined;
  onTrackOrder: (orderId: string | undefined) => void;
}) {
  const tracking = useTrackingSearch(onTrackOrder);
  const { searched } = tracking;
  const sectionRef = useRef<HTMLElement>(null);
  const showOrder = (orderId: string) => {
    tracking.clearSearch();
    tracking.clearFieldError();
    onTrackOrder(orderId);
    // The result opens above the list: without this, a tap on a phone seems to do nothing.
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    sectionRef.current?.scrollIntoView({
      behavior: reduceMotion ? "auto" : "smooth",
      block: "start",
    });
  };
  return (
    <section ref={sectionRef} className="space-y-4" aria-label="Rastreio dos pedidos">
      <TrackingSearchForm
        error={tracking.fieldError}
        looking={tracking.looking}
        onSearch={(query) => void tracking.search(query)}
        onInvalid={tracking.showFieldError}
        onEdit={tracking.clearFieldError}
      />
      {tracking.looking ? <ResultSkeleton /> : null}
      {/* A new search or another order rises in again; the same one refreshed stays still. */}
      {searched === null ? null : (
        <div key={searched} className="motion-rise">
          <SearchResult query={searched} />
        </div>
      )}
      {trackOrder !== undefined && showsOpenedOrder({ trackOrder, ...tracking }) ? (
        <div key={trackOrder} className="motion-rise">
          <OrderResult orderId={trackOrder} />
        </div>
      ) : null}
      <InTransitList onOpen={showOrder} />
    </section>
  );
}

function TrackingSearchForm({
  error,
  looking,
  onSearch,
  onInvalid,
  onEdit,
}: {
  error: string | null;
  looking: boolean;
  onSearch: (query: string) => void;
  onInvalid: (message: string) => void;
  onEdit: () => void;
}) {
  const [term, setTerm] = useState("");
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const parsed = trackingQuerySchema.safeParse({ query: term });
    if (!parsed.success) {
      onInvalid(parsed.error.issues[0]?.message ?? "Confira o que foi digitado");
      return;
    }
    onSearch(parsed.data.query);
  };
  return (
    <form
      onSubmit={submit}
      className="flex min-w-0 flex-1 flex-col gap-3 sm:flex-row sm:items-start"
      noValidate
    >
      <div className="sm:max-w-md sm:flex-1">
        <Field
          label="Código de rastreio ou número do pedido"
          placeholder={`Ex.: ${CORREIOS_CODE_EXAMPLE} ou 2000012345`}
          value={term}
          error={error}
          maxLength={TRACKING_QUERY_MAX_LENGTH}
          autoCapitalize="characters"
          autoCorrect="off"
          autoComplete="off"
          spellCheck={false}
          enterKeyHint="search"
          reserveNote
          onChange={(value) => {
            setTerm(value);
            onEdit();
          }}
        />
      </div>
      {/* Level with the input below the label (14px line + 8px gap), even under an error. */}
      <Button type="submit" className="sm:mt-5.5" disabled={looking}>
        {looking ? "Rastreando…" : "Rastrear"}
      </Button>
    </form>
  );
}

/** A parcel in its own shape while the carrier is read: header, explanation, steps, code. */
function ResultSkeleton() {
  return (
    <output
      aria-busy="true"
      aria-label="Consultando rastreio"
      className="surface-card block space-y-5 rounded-3xl bg-card p-5 sm:p-6"
    >
      <div className="space-y-2">
        <Skeleton className="h-4 w-44" />
        <Skeleton className="h-3.5 w-56 max-w-full" />
      </div>
      <Skeleton className="h-24 rounded-xl" />
      <div className="grid grid-cols-4 gap-2">
        {PROGRESS_SKELETON.map((key) => (
          <Skeleton key={key} className="h-3 rounded-full" />
        ))}
      </div>
      <Skeleton className="h-16 rounded-2xl" />
    </output>
  );
}

const PROGRESS_SKELETON = ["a", "b", "c", "d"];
const ROW_SKELETON = ["a", "b", "c", "d"];

/** The list of parcels on their way, in its own shape while it loads. */
function InTransitSkeleton() {
  return (
    <output aria-label="Carregando pedidos a caminho" className="block space-y-2">
      <Skeleton className="h-5 w-36" />
      <div className="surface-card divide-y rounded-3xl bg-card px-5">
        {ROW_SKELETON.map((key) => (
          <div key={key} className="flex items-center gap-3 py-4 sm:min-h-[7.5625rem]">
            <div className="flex-1 space-y-2">
              <Skeleton className="h-4 w-40" />
              <Skeleton className="h-3.5 w-64 max-w-full" />
            </div>
            <Skeleton className="h-11 w-32 rounded-xl" />
          </div>
        ))}
      </div>
    </output>
  );
}

function SearchResult({ query }: { query: string }) {
  const search = useQuery(trackingSearchQueryOptions(query));
  if (search.isPending) {
    return <ResultSkeleton />;
  }
  if (search.isError) {
    return (
      <ErrorState message={errorMessage(search.error)} onRetry={() => void search.refetch()} />
    );
  }
  return <TrackingResult result={search.data} query={query} />;
}

function OrderResult({ orderId }: { orderId: string }) {
  const order = useQuery(orderTrackingQueryOptions(orderId));
  if (order.isPending) {
    return <ResultSkeleton />;
  }
  if (order.isError) {
    return <ErrorState message={errorMessage(order.error)} onRetry={() => void order.refetch()} />;
  }
  return <TrackingResult result={order.data} query={null} />;
}

/** A short, announced message in place of a result. */
function ResultMessage({ children }: { children: string }) {
  return (
    <output className="surface-card block rounded-3xl bg-card px-5 py-4 text-sm">{children}</output>
  );
}

function TrackingResult({ result, query }: { result: TrackingSearchResult; query: string | null }) {
  // The box shows this as its own message instead; a result read from the cache may still say it.
  if (result.kind === "invalid_code") {
    return null;
  }
  if (result.kind === "order_not_found") {
    return (
      <ResultMessage>
        {`Não achamos um pedido encaminhado com o número ${query ?? ""}. Confira o número ou procure pelo código de rastreio.`}
      </ResultMessage>
    );
  }
  if (result.kind === "manual") {
    return <ManualTracking result={result} />;
  }
  if (result.parcels.length === 0) {
    return (
      <ResultMessage>
        Este pedido ainda não foi encaminhado, então não há envio para rastrear.
      </ResultMessage>
    );
  }
  return (
    <div className="space-y-4">
      {result.parcels.map((parcel) => (
        <TrackingParcel
          key={parcel.shipmentId}
          parcel={parcel}
          actions={<BuyerLinkButton shipmentId={parcel.shipmentId} />}
        />
      ))}
    </div>
  );
}

type InTransitRow = Awaited<
  ReturnType<typeof import("@/features/tracking/order-tracking.functions").parcelsInTransitFn>
>[number];

function InTransitRowView({
  row,
  onOpen,
}: {
  row: InTransitRow;
  onOpen: (orderId: string) => void;
}) {
  return (
    <li
      // The hover tint is an inset, rounded layer, as on the other Pedidos lists.
      className="group/row relative isolate flex flex-wrap items-center gap-3 py-4 sm:min-h-[7.5625rem] before:pointer-events-none before:absolute before:-inset-x-2.5 before:inset-y-1 before:-z-10 before:rounded-2xl before:bg-foreground/[0.03] before:opacity-0 before:transition-opacity before:duration-150 hover:before:opacity-100"
    >
      <div className="min-w-0 flex-[1_1_12rem] space-y-0.5">
        <p className="truncate font-medium">Pedido {row.externalOrderId}</p>
        <p className="truncate text-sm text-muted-foreground">
          {row.catalogKind === "seller" ? "Seu envio" : row.supplierName} ·{" "}
          {trackingLine(row.carrier, row.trackingCode ?? "")}
        </p>
      </div>
      {row.delay === null ? null : <ShipmentDelayNote delay={row.delay} />}
      <Button
        variant="outline"
        className={SECONDARY_ROW_ACTION}
        onClick={() => onOpen(row.orderId)}
      >
        Ver rastreio
      </Button>
    </li>
  );
}

/** The reseller's parcels on their way, the latest orders first. */
function InTransitList({ onOpen }: { onOpen: (orderId: string) => void }) {
  const query = useQuery(parcelsInTransitQueryOptions());
  if (query.isPending) {
    return <InTransitSkeleton />;
  }
  if (query.isError) {
    return <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />;
  }
  if (query.data.length === 0) {
    return (
      <EmptyState
        icon={DeliveryIcon}
        title="Nenhum pedido a caminho"
        description="Quando um fornecedor enviar um pedido com código de rastreio, ele aparece aqui."
      />
    );
  }
  return (
    <section aria-labelledby="in-transit-title" className="motion-rise space-y-2">
      <h2 id="in-transit-title" className="section-title">
        Pedidos a caminho
      </h2>
      <ul className="motion-list surface-card divide-y rounded-3xl bg-card px-5">
        {query.data.map((row) => (
          <InTransitRowView key={row.shipmentId} row={row} onOpen={onOpen} />
        ))}
      </ul>
    </section>
  );
}
