import { optionalParameter } from "@sellbridge/shared/schemas";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { z } from "zod";
import {
  adminListCatalogProductsFn,
  adminProductFilterOptionsFn,
  adminProductListSearchSchema,
} from "@/features/seller-products/products.functions";
import {
  adminProductFilterGroups,
  adminProductFilterPatch,
} from "@/features/seller-products/admin-product-filters";
import { AdminPage, AdminPanel, AdminTabs, type AdminTab } from "@/components/admin-console";
import { CatalogProductTable } from "@/components/admin-suppliers/catalog-product-table";
import { ProductEditor } from "@/components/seller-products/product-editor";
import {
  FilterPanel,
  ListToolbar,
  type FilterSelection,
  type FilterToggleSpec,
} from "@/components/data/list-toolbar";
import { SearchInput } from "@/components/data/search-input";
import { useUrlSearchQuery } from "@/hooks/use-url-search-query";

export const Route = createFileRoute("/_app/admin/products")({
  validateSearch: adminProductListSearchSchema.extend({ product: optionalParameter(z.uuid()) }),
  head: () => ({ meta: [{ title: "Produtos (equipe) | SellBridge" }] }),
  component: AdminProductsPage,
});

type AdminProductSearch = z.infer<typeof adminProductListSearchSchema>;

/** Suppliers and categories change rarely: the filter list is reused for a few minutes. */
const FILTER_OPTIONS_STALE_MS = 5 * 60_000;

/** Where a product comes from, as tabs: one tap, and the origin stays in the address. */
const ORIGIN_TABS = [
  { key: "all", label: "Todos" },
  { key: "seller", label: "Próprios dos revendedores" },
  { key: "supplier", label: "Catálogo de fornecedores" },
] as const satisfies readonly { key: AdminProductSearch["origin"]; label: string }[];

function originTabs(search: AdminProductSearch): AdminTab[] {
  return ORIGIN_TABS.map((tab) => ({
    key: tab.key,
    label: tab.label,
    link: { to: "/admin/products", search: { ...search, origin: tab.key, page: 1 } },
  }));
}

/** Opened from a customer's page, the list keeps only that customer's products until turned off. */
function customerToggles(search: AdminProductSearch): FilterToggleSpec[] {
  if (search.tenantId === undefined) {
    return [];
  }
  return [{ key: "customer", label: "Só o cliente escolhido", checked: true }];
}

function filterPatch(
  search: AdminProductSearch,
  { groups, toggles }: FilterSelection,
): Partial<AdminProductSearch> {
  return {
    ...adminProductFilterPatch(groups),
    tenantId: toggles.customer === true ? search.tenantId : undefined,
    page: 1,
  };
}

/** Search on the left; "Filtros" with situation, stock, category, supplier and the customer. */
function AdminProductsToolbar({
  search,
  onChange,
}: {
  search: AdminProductSearch;
  onChange: (change: Partial<AdminProductSearch>) => void;
}) {
  const { term, setTerm } = useUrlSearchQuery({
    urlQuery: search.query,
    commitQuery: (query) => onChange({ query, page: 1 }),
  });
  const options = useQuery({
    queryKey: ["admin-catalog", "filter-options"],
    queryFn: () => adminProductFilterOptionsFn(),
    staleTime: FILTER_OPTIONS_STALE_MS,
  });
  return (
    <ListToolbar
      search={
        <SearchInput
          label="Buscar produto, código, cliente ou fornecedor"
          placeholder="Produto, código, cliente ou fornecedor"
          className="w-full"
          value={term}
          onValueChange={setTerm}
        />
      }
    >
      <FilterPanel
        groups={adminProductFilterGroups(search, options.data)}
        toggles={customerToggles(search)}
        onApply={(selection) => onChange(filterPatch(search, selection))}
      />
    </ListToolbar>
  );
}

function AdminProductsPage() {
  const { product, ...search } = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const query = useQuery({
    queryKey: ["admin-catalog", "list", search],
    queryFn: () => adminListCatalogProductsFn({ data: search }),
  });
  if (product !== undefined && search.tenantId !== undefined)
    return (
      <ProductEditor
        key={`${search.tenantId}-${product}`}
        productId={product}
        adminTenantId={search.tenantId}
        onBack={() =>
          void navigate({ search: (previous) => ({ ...previous, product: undefined }) })
        }
        onOpen={(id) => void navigate({ search: (previous) => ({ ...previous, product: id }) })}
      />
    );
  return (
    <AdminPage
      title="Produtos"
      description="Estoque dos revendedores e produtos dos fornecedores. Toda alteração pede um motivo e fica no histórico."
      tabs={
        <AdminTabs label="Origem do produto" tabs={originTabs(search)} current={search.origin} />
      }
    >
      <AdminProductsToolbar
        search={search}
        onChange={(change) =>
          void navigate({ search: (previous) => ({ ...previous, ...change }), replace: true })
        }
      />
      <AdminPanel label="Lista de produtos" flush>
        <div aria-busy={query.isFetching}>
          <CatalogProductTable
            query={query}
            onOpen={(tenantId, productId) =>
              void navigate({
                search: (previous) => ({ ...previous, tenantId, product: productId }),
              })
            }
            onPageChange={(page) =>
              void navigate({ search: (previous) => ({ ...previous, page }) })
            }
          />
        </div>
      </AdminPanel>
    </AdminPage>
  );
}
