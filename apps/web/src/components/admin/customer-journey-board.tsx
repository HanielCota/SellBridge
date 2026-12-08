import type { CustomerStage } from "@sellbridge/shared/customer-health";
import { Link } from "@tanstack/react-router";
import {
  AdminGrid,
  AdminPanel,
  AdminRows,
  AdminStatus,
  type AdminTone,
} from "@/components/admin-console";
import { CustomerScore } from "@/components/admin/customer-cells";
import { MarketplaceMark } from "@/components/stores/marketplace-mark";
import type { JourneyColumn, RankedCustomer } from "@/features/admin/customer-ranking";
import { healthHeadline } from "@/features/admin/issue-copy";
import { HintedText } from "@/components/ui/hint";
import { Skeleton } from "@/components/ui/skeleton";

const STAGES: Record<CustomerStage, { label: string; hint: string; tone: AdminTone }> = {
  at_risk: { label: "Em risco", hint: "Loja ou publicações paradas", tone: "danger" },
  cooling: { label: "Esfriando", hint: "Vendas em queda ou sem acesso", tone: "warning" },
  setup: { label: "Configurando", hint: "Ainda nos primeiros passos", tone: "neutral" },
  selling: { label: "Vendendo", hint: "Tudo funcionando", tone: "success" },
};

/** The stages that need the team come first. */
const STAGE_ORDER: readonly CustomerStage[] = ["at_risk", "cooling", "setup", "selling"];

function StoreMarks({ customer }: { customer: RankedCustomer }) {
  if (customer.stores.length === 0) {
    return null;
  }
  return (
    <span className="flex shrink-0 gap-1">
      {customer.stores.map((store) => (
        <HintedText
          key={`${store.marketplace}-${store.shopName}`}
          label={store.shopName}
          focusable={false}
        >
          <MarketplaceMark marketplace={store.marketplace} className="size-5 rounded-md" />
        </HintedText>
      ))}
    </span>
  );
}

/** One customer of a stage: opens their summary in the list, where every action is. */
function JourneyRow({ customer }: { customer: RankedCustomer }) {
  return (
    <li>
      <Link
        from="/admin/clientes/"
        to="."
        search={(previous) => ({
          ...previous,
          view: "list",
          query: customer.email,
          issue: undefined,
          open: customer.id,
          page: 1,
        })}
        className="flex items-center gap-3 px-5 py-3 outline-none transition-colors duration-150 hover:bg-muted/60 focus-visible:bg-muted/60 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset"
      >
        <CustomerScore score={customer.health.score} focusable={false} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium">{customer.name}</span>
          <span className="block truncate text-footnote text-muted-foreground">
            {healthHeadline(customer.health)}
          </span>
        </span>
        <StoreMarks customer={customer} />
      </Link>
    </li>
  );
}

function StageBody({ column }: { column: JourneyColumn }) {
  const hidden = column.total - column.customers.length;
  if (column.customers.length === 0) {
    return <p className="px-5 py-4 text-footnote text-muted-foreground">Ninguém aqui agora.</p>;
  }
  return (
    <>
      <AdminRows>
        {column.customers.map((customer) => (
          <JourneyRow key={customer.id} customer={customer} />
        ))}
      </AdminRows>
      {hidden > 0 ? (
        <p className="border-t border-border px-5 py-3 text-footnote text-muted-foreground">
          e mais {hidden} {hidden === 1 ? "cliente" : "clientes"}
        </p>
      ) : null}
    </>
  );
}

/**
 * Customers laid out by where they are in their life on the platform, the stages that need the
 * team first. The weakest account in each stage comes first.
 */
export function CustomerJourneyBoard({ columns }: { columns: readonly JourneyColumn[] }) {
  const ordered = STAGE_ORDER.flatMap((stage) =>
    columns.filter((column) => column.stage === stage),
  );
  return (
    <AdminGrid columns={2} className="2xl:grid-cols-4">
      {ordered.map((column) => {
        const stage = STAGES[column.stage];
        return (
          <AdminPanel
            key={column.stage}
            label={stage.label}
            title={<AdminStatus tone={stage.tone} label={stage.label} />}
            description={stage.hint}
            count={column.total}
            flush
          >
            <StageBody column={column} />
          </AdminPanel>
        );
      })}
    </AdminGrid>
  );
}

const SKELETON_ROW_KEYS = ["a", "b", "c"] as const;

/** The board loading in its own shape: one column per stage, a few customer rows in each. */
export function CustomerJourneySkeleton() {
  return (
    <output aria-label="Carregando jornada" className="block">
      <AdminGrid columns={2} className="2xl:grid-cols-4">
        {STAGE_ORDER.map((stage) => (
          <AdminPanel key={stage} title={<Skeleton className="h-6 w-28 rounded-full" />} flush>
            <div className="divide-y divide-border">
              {SKELETON_ROW_KEYS.map((key) => (
                <div key={key} className="flex items-center gap-3 px-5 py-3">
                  <Skeleton className="size-9 shrink-0 rounded-full" />
                  <div className="min-w-0 flex-1 space-y-2">
                    <Skeleton className="h-4 w-36 max-w-full" />
                    <Skeleton className="h-3.5 w-48 max-w-full" />
                  </div>
                </div>
              ))}
            </div>
          </AdminPanel>
        ))}
      </AdminGrid>
    </output>
  );
}
