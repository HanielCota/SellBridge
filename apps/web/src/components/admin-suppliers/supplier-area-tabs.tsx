import { useQuery } from "@tanstack/react-query";
import { AdminTabs, type AdminTab } from "@/components/admin-console";
import { reviewQueueQueryOptions } from "@/features/admin-product-review/review.queries";
import { supplierApprovalCountQueryOptions } from "@/features/supplier-approval/approval.queries";

export type SupplierAreaView = "products-review" | "approval" | "all" | "no-panel";

/** The same page the queue opens without a search, so the count shares its cache. */
const FIRST_QUEUE_PAGE = { page: 1 } as const;

function areaTabs(counts: {
  productsReview: number | undefined;
  approval: number | undefined;
  withoutPanel: number | undefined;
}): AdminTab[] {
  return [
    {
      key: "products-review",
      label: "Produtos em análise",
      link: { to: "/admin/fornecedores/analise" },
      ...(counts.productsReview === undefined ? {} : { count: counts.productsReview }),
    },
    {
      key: "approval",
      label: "Cadastros em análise",
      link: { to: "/admin/fornecedores/aprovacao" },
      ...(counts.approval === undefined ? {} : { count: counts.approval }),
    },
    { key: "all", label: "Todos os fornecedores", link: { to: "/admin/fornecedores" } },
    {
      key: "no-panel",
      label: "Sem painel",
      link: { to: "/admin/fornecedores", search: { panel: "none" } },
      ...(counts.withoutPanel === undefined ? {} : { count: counts.withoutPanel }),
    },
  ];
}

/**
 * The supplier area's views, queues first: what waits for the team (products and sign-ups to
 * review) before the full list and the suppliers still ordering only by link.
 */
export function SupplierAreaTabs({
  current,
  withoutPanel,
}: {
  current: SupplierAreaView;
  /** Known only on the supplier list, which counts it with its page. */
  withoutPanel?: number;
}) {
  const approval = useQuery(supplierApprovalCountQueryOptions());
  const productsReview = useQuery(reviewQueueQueryOptions(FIRST_QUEUE_PAGE));
  return (
    <AdminTabs
      label="Visões de fornecedores"
      current={current}
      tabs={areaTabs({
        productsReview: productsReview.data?.total,
        approval: approval.data,
        withoutPanel,
      })}
    />
  );
}
