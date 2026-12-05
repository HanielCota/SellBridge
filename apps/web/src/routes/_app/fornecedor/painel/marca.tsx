import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useNavigate, useRouter } from "@tanstack/react-router";
import { PageHeader } from "@/components/layout/page-header";
import { PanelNotice } from "@/components/supplier-panel/panel-notice";
import { BrandForm } from "@/components/supplier-panel/brand/brand-form";
import { getOwnBrandFn } from "@/features/supplier-panel/brand/brand.functions";
import { brandSectionOf, type BrandSection } from "@/features/supplier-panel/brand/brand-sections";

export const Route = createFileRoute("/_app/fornecedor/painel/marca")({
  // "?secao=nota-fiscal" opens the invoice tab; the brand tab keeps a clean address.
  validateSearch: (search: Record<string, unknown>): { secao?: BrandSection } =>
    brandSectionOf(search.secao) === "nota-fiscal" ? { secao: "nota-fiscal" } : {},
  loader: async () => getOwnBrandFn(),
  head: () => ({ meta: [{ title: "Marca | Painel do fornecedor" }] }),
  component: SupplierBrandPage,
});

function SupplierBrandPage() {
  const { brand, account, categoryNames } = Route.useLoaderData();
  const router = useRouter();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const section = brandSectionOf(Route.useSearch().secao);
  return (
    <div className="w-full space-y-8">
      <PageHeader title="Marca" />
      <PanelNotice />
      <BrandForm
        key={brand?.id ?? "new"}
        brand={brand}
        account={account}
        categoryNames={categoryNames}
        section={section}
        onSectionChange={(next) =>
          void navigate({
            to: "/fornecedor/painel/marca",
            search: next === "nota-fiscal" ? { secao: next } : {},
            resetScroll: false,
          })
        }
        onSaved={async () => {
          await router.invalidate();
          // Saving venda à ordem turns its Bling notes on: the status under the choice reloads.
          await queryClient.invalidateQueries({ queryKey: ["supplier-panel"] });
          // A new brand goes on to its first product; an edit stays on the page.
          if (brand === null) {
            await navigate({ to: "/fornecedor/painel/produtos" });
          }
        }}
      />
    </div>
  );
}
