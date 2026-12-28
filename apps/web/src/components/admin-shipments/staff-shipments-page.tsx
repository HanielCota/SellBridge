import { CloseIcon, DeliveryIcon } from "@/components/icons/solar";
import type { listStaffShipments } from "@sellbridge/database/repositories";
import {
  STAFF_SHIPMENT_GROUP_LABELS,
  STAFF_SHIPMENT_GROUPS,
  type StaffShipmentGroup,
  type StaffShipmentSearch,
} from "@sellbridge/shared/schemas";
import { SHIPMENT_DELAY_LABELS } from "@sellbridge/shared/shipment-delay";
import { useQuery } from "@tanstack/react-query";
import {
  AdminPage,
  AdminPanel,
  AdminStatus,
  AdminTabs,
  type AdminTab,
  type AdminTone,
} from "@/components/admin-console";
import { ListToolbar } from "@/components/data/list-toolbar";
import { PaginationBar } from "@/components/data/pagination-bar";
import { SmartDate } from "@/components/data/smart-date";
import { SearchInput } from "@/components/data/search-input";
import type { StatusTone } from "@/components/data/tone-status";
import { EmptyState } from "@/components/feedback/empty-state";
import { ErrorState } from "@/components/feedback/error-state";
import { ParcelTeamRefund } from "@/components/admin-problems/team-refund";
import { StaffOnBehalfLabel } from "@/components/admin-shipments/staff-on-behalf-label";
import { Icon } from "@/components/icons/icon";
import { TrackingParcel } from "@/components/tracking/tracking-parcel";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  staffParcelTrackingQueryOptions,
  staffShipmentCountsQueryOptions,
  staffShipmentsQueryOptions,
} from "@/features/admin-shipments/shipments.queries";
import { toggleChosenShipment } from "@/features/admin-shipments/chosen-shipment";
import { FULFILLMENT_TONES, parcelStatusLabel } from "@/features/fulfillment/shipment-timeline";
import { isParcelComingBack } from "@sellbridge/shared/supplier-panel-orders";
import { trackingLine } from "@/features/fulfillment/tracking-line";
import { useUrlSearchQuery } from "@/hooks/use-url-search-query";
import { errorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";

type StaffShipmentRow = Awaited<ReturnType<typeof listStaffShipments>>["items"][number];

const NO_TRACKING_YET = "Sem rastreio ainda";

/** When the parcel last changed, so "Aguardando fornecedor" says since when it waits. */
function LastChange({ row }: { row: StaffShipmentRow }) {
  return (
    <p className="text-footnote whitespace-nowrap text-muted-foreground">
      Mudou <SmartDate date={new Date(row.updatedAt)} />
    </p>
  );
}

/** The shared fulfillment tones in the team console's words ("muted" is "neutral" here). */
const ADMIN_TONES: Record<StatusTone, AdminTone> = {
  success: "success",
  warning: "warning",
  danger: "danger",
  info: "info",
  muted: "neutral",
  returned: "neutral",
};

function ShipmentStatus({ row }: { row: StaffShipmentRow }) {
  const tone = isParcelComingBack(row.orderStatus, row.status)
    ? "warning"
    : ADMIN_TONES[FULFILLMENT_TONES[row.status]];
  return (
    <AdminStatus
      tone={tone}
      label={parcelStatusLabel(row.orderStatus, row.status, row.catalogKind)}
      dot={false}
    />
  );
}

function DelayStatus({ row }: { row: StaffShipmentRow }) {
  if (row.delay === null) {
    return null;
  }
  return <AdminStatus tone="warning" label={SHIPMENT_DELAY_LABELS[row.delay]} dot={false} />;
}

/** The work queues as tabs, each with how many parcels it holds ("Atrasados 3"). */
function groupTabs(
  search: StaffShipmentSearch,
  counts: Record<StaffShipmentGroup, number> | undefined,
): AdminTab[] {
  return STAFF_SHIPMENT_GROUPS.map((group) => ({
    key: group,
    label: STAFF_SHIPMENT_GROUP_LABELS[group],
    link: { to: "/admin/envios", search: { ...search, group, page: 1 } },
    ...(counts === undefined ? {} : { count: counts[group] }),
  }));
}

function TrackingText({ row }: { row: StaffShipmentRow }) {
  if (row.trackingCode === null) {
    return <span className="text-muted-foreground">{NO_TRACKING_YET}</span>;
  }
  return <>{trackingLine(row.carrier, row.trackingCode)}</>;
}

function ShipmentRow({
  row,
  selected,
  compact,
  onSelect,
}: {
  row: StaffShipmentRow;
  selected: boolean;
  /** The tracking panel is open beside the list: the tracking goes under the order code. */
  compact: boolean;
  onSelect: (shipmentId: string) => void;
}) {
  return (
    <TableRow
      data-state={selected ? "selected" : undefined}
      // The order button stretches over the whole row, so a click anywhere opens the tracking.
      className={cn("relative h-26 cursor-pointer hover:bg-muted/40", selected && "bg-muted/50")}
    >
      <TableCell className="align-top">
        <button
          type="button"
          data-shipment-id={row.shipmentId}
          // The column header already says "Pedido"; screen readers still hear it on the button.
          className="block max-w-full truncate rounded text-left font-medium underline-offset-4 outline-none after:absolute after:inset-0 after:content-[''] hover:underline focus-visible:ring-2 focus-visible:ring-ring"
          aria-pressed={selected}
          onClick={() => onSelect(row.shipmentId)}
        >
          <span className="sr-only">Pedido </span>
          {row.externalOrderId}
        </button>
        {compact ? (
          <p className="mt-1 text-footnote break-all whitespace-normal">
            <TrackingText row={row} />
          </p>
        ) : null}
      </TableCell>
      <TableCell className="align-top whitespace-normal">
        <p className="line-clamp-2 [overflow-wrap:anywhere]">{row.sellerName}</p>
        <p className="line-clamp-2 text-footnote [overflow-wrap:anywhere] text-muted-foreground">
          {row.catalogKind === "seller" ? "Estoque do revendedor" : row.supplierName}
        </p>
      </TableCell>
      {compact ? null : (
        <TableCell className="align-top text-footnote break-all whitespace-normal">
          <TrackingText row={row} />
        </TableCell>
      )}
      <TableCell className="align-top">
        <div className="flex flex-col items-start gap-1.5">
          <ShipmentStatus row={row} />
          <DelayStatus row={row} />
          <LastChange row={row} />
        </div>
      </TableCell>
    </TableRow>
  );
}

/** One shipment as a card on phones, where four columns squeeze words apart (like Chamados). */
function MobileShipmentRow({
  row,
  selected,
  onSelect,
}: {
  row: StaffShipmentRow;
  selected: boolean;
  onSelect: (shipmentId: string) => void;
}) {
  return (
    <li className={cn("relative space-y-1.5 px-5 py-4", selected && "bg-muted/50")}>
      <div className="flex items-start justify-between gap-3">
        <button
          type="button"
          data-shipment-id={row.shipmentId}
          className="min-w-0 rounded text-left font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring [overflow-wrap:anywhere] underline-offset-4 after:absolute after:inset-0 after:content-[''] hover:underline"
          aria-pressed={selected}
          onClick={() => onSelect(row.shipmentId)}
        >
          Pedido {row.externalOrderId}
        </button>
        <ShipmentStatus row={row} />
      </div>
      <DelayStatus row={row} />
      <p className="truncate text-sm text-muted-foreground">
        {row.sellerName} ·{" "}
        {row.catalogKind === "seller" ? "Estoque do revendedor" : row.supplierName}
      </p>
      <p className="text-sm [overflow-wrap:anywhere] text-muted-foreground">
        {row.trackingCode === null ? NO_TRACKING_YET : trackingLine(row.carrier, row.trackingCode)}
      </p>
      <LastChange row={row} />
    </li>
  );
}

type ShipmentsQuery = ReturnType<typeof useShipments>;

function useShipments(search: StaffShipmentSearch) {
  return useQuery(
    staffShipmentsQueryOptions({ group: search.group, query: search.query, page: search.page }),
  );
}

function ShipmentsSkeleton() {
  return (
    <output className="block space-y-3 p-5" aria-label="Carregando envios">
      {["a", "b", "c", "d", "e", "f"].map((key) => (
        <div key={key} className="grid grid-cols-[1fr_1fr_1fr_8rem] items-center gap-4">
          <Skeleton className="h-4" />
          <Skeleton className="h-9" />
          <Skeleton className="h-4" />
          <Skeleton className="h-6" />
        </div>
      ))}
    </output>
  );
}

function ShipmentsTable({
  query,
  selectedId,
  onSelect,
  onPageChange,
}: {
  query: ShipmentsQuery;
  selectedId: string | undefined;
  onSelect: (shipmentId: string) => void;
  onPageChange: (page: number) => void;
}) {
  if (query.isPending) {
    return <ShipmentsSkeleton />;
  }
  if (query.isError) {
    return (
      <div className="p-4">
        <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />
      </div>
    );
  }
  if (query.data.items.length === 0) {
    return (
      <EmptyState
        bare
        icon={DeliveryIcon}
        title="Nenhum envio com esse filtro ou busca"
        description="Troque a aba ou procure por outro código, pedido ou cliente."
      />
    );
  }
  return (
    <>
      <ShipmentsTableBody rows={query.data.items} selectedId={selectedId} onSelect={onSelect} />
      <div className="border-t px-5 py-3">
        <PaginationBar
          page={query.data.page}
          totalPages={query.data.totalPages}
          total={query.data.total}
          onPageChange={onPageChange}
        />
      </div>
    </>
  );
}

function ShipmentsTableBody({
  rows,
  selectedId,
  onSelect,
}: {
  rows: readonly StaffShipmentRow[];
  selectedId: string | undefined;
  onSelect: (shipmentId: string) => void;
}) {
  // With the tracking panel open the list is narrower: three columns, tracking under the order.
  const compact = selectedId !== undefined;
  return (
    <div className="motion-table-rows overflow-x-auto">
      <ul aria-label="Envios" className="motion-list divide-y divide-border md:hidden">
        {rows.map((row) => (
          <MobileShipmentRow
            key={row.shipmentId}
            row={row}
            selected={row.shipmentId === selectedId}
            onSelect={onSelect}
          />
        ))}
      </ul>
      <Table className="table-fixed max-md:hidden">
        <TableHeader>
          <TableRow>
            <TableHead className={compact ? "w-[36%]" : "w-[26%]"}>
              {compact ? "Pedido e rastreio" : "Pedido"}
            </TableHead>
            <TableHead className={compact ? "w-[34%]" : "w-[28%]"}>
              Revendedor e fornecedor
            </TableHead>
            {compact ? null : <TableHead className="w-[22%]">Rastreio</TableHead>}
            <TableHead className={compact ? "w-[30%]" : "w-[24%]"}>Situação</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <ShipmentRow
              key={row.shipmentId}
              row={row}
              selected={row.shipmentId === selectedId}
              compact={compact}
              onSelect={onSelect}
            />
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

/** The side panel after the chosen parcel vanished: one line, in a panel. */
function ParcelNote({ children }: { children: string }) {
  return (
    <AdminPanel title="Rastreio">
      <p className="text-sm text-muted-foreground">{children}</p>
    </AdminPanel>
  );
}

function ParcelDetail({ shipmentId }: { shipmentId: string }) {
  const query = useQuery(staffParcelTrackingQueryOptions(shipmentId));
  if (query.isPending) {
    return <Skeleton className="h-80 rounded-2xl" />;
  }
  if (query.isError) {
    return <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />;
  }
  if (query.data === null) {
    return <ParcelNote>Este envio não existe mais.</ParcelNote>;
  }
  return (
    <>
      <ParcelTeamRefund shipmentId={shipmentId} />
      <StaffOnBehalfLabel shipmentId={shipmentId} />
      <TrackingParcel parcel={query.data} reader="staff" />
    </>
  );
}

/** The chosen parcel in the side column, kept in view while the list scrolls. */
function ChosenParcel({ shipmentId, onClose }: { shipmentId: string; onClose: () => void }) {
  return (
    <aside
      aria-label="Envio escolhido"
      className="flex min-w-0 flex-col gap-4 lg:sticky lg:top-[calc(var(--app-header-height,0px)+1rem)]"
    >
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-sm font-medium">Rastreio</h2>
        <Button variant="ghost" size="sm" aria-label="Fechar rastreio" onClick={onClose}>
          <Icon icon={CloseIcon} aria-hidden="true" />
          Fechar
        </Button>
      </div>
      <ParcelDetail shipmentId={shipmentId} />
    </aside>
  );
}

/** After the panel closes, focus goes back to the order that opened it (the visible layout's). */
function focusOrderButton(shipmentId: string) {
  const buttons = document.querySelectorAll<HTMLButtonElement>(
    `button[data-shipment-id="${CSS.escape(shipmentId)}"]`,
  );
  const visible = Array.from(buttons).find((button) => button.offsetParent !== null);
  visible?.focus();
}

/** The list, and beside it the chosen parcel's tracking; without a choice the list takes it all. */
function ShipmentsWorkArea({
  search,
  onSearchChange,
}: {
  search: StaffShipmentSearch;
  onSearchChange: (patch: Partial<StaffShipmentSearch>) => void;
}) {
  const query = useShipments(search);
  const chosen = search.shipment;
  return (
    <div
      className={cn(
        "grid grid-cols-1 gap-4 lg:items-start",
        chosen !== undefined && "lg:grid-cols-[minmax(0,1fr)_24rem]",
      )}
    >
      <AdminPanel label={`Envios: ${STAFF_SHIPMENT_GROUP_LABELS[search.group]}`} flush>
        <ShipmentsTable
          query={query}
          selectedId={chosen}
          onSelect={(pressed) =>
            onSearchChange({ shipment: toggleChosenShipment(chosen, pressed) })
          }
          onPageChange={(page) => onSearchChange({ page })}
        />
      </AdminPanel>
      {chosen === undefined ? null : (
        <ChosenParcel
          shipmentId={chosen}
          onClose={() => {
            onSearchChange({ shipment: undefined });
            focusOrderButton(chosen);
          }}
        />
      )}
    </div>
  );
}

/**
 * `/admin/envios`: the team's parcel work list. The queues (late, with a problem…) are tabs with
 * their counts, the search sits above the list, and the chosen parcel opens in the side column.
 */
export function StaffShipmentsPage({
  search,
  onSearchChange,
}: {
  search: StaffShipmentSearch;
  onSearchChange: (patch: Partial<StaffShipmentSearch>) => void;
}) {
  const counts = useQuery(staffShipmentCountsQueryOptions());
  const { term, setTerm } = useUrlSearchQuery({
    urlQuery: search.query,
    commitQuery: (value) => onSearchChange({ query: value, page: 1 }),
  });
  return (
    <AdminPage
      title="Envios"
      description="Os pacotes de todos os clientes, da última mudança para a mais antiga."
      tabs={
        <AdminTabs
          label="Fila de envios"
          tabs={groupTabs(search, counts.data)}
          current={search.group}
        />
      }
    >
      <ListToolbar
        search={
          <SearchInput
            label="Buscar envios"
            placeholder="Código, pedido ou cliente"
            className="w-full"
            iconClassName="left-3.5"
            inputClassName="pl-10"
            value={term}
            onValueChange={setTerm}
          />
        }
      />
      <ShipmentsWorkArea search={search} onSearchChange={onSearchChange} />
    </AdminPage>
  );
}
