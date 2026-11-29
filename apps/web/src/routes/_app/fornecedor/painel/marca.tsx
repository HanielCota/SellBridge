import { createFileRoute, useNavigate, useRouter } from "@tanstack/react-router";
import { PageHeader } from "@/components/layout/page-header";
import { PanelNotice } from "@/components/supplier-panel/panel-notice";
import { BrandForm } from "@/components/supplier-panel/brand/brand-form";
import { getOwnBrandFn } from "@/features/supplier-panel/brand/brand.functions";

export const Route = createFileRoute("/_app/fornecedor/painel/marca")({
  loader: async () => getOwnBrandFn(),
  head: () => ({ meta: [{ title: "Marca | Painel do fornecedor" }] }),
  component: SupplierBrandPage,
});

function SupplierBrandPage() {
  const { brand, account, categoryNames } = Route.useLoaderData();
  const router = useRouter();
  const navigate = useNavigate();
  return (
    <div className="w-full space-y-8">
      <PageHeader title="Marca" />
      <PanelNotice />
      <BrandForm
        key={brand?.id ?? "new"}
        brand={brand}
        account={account}
        categoryNames={categoryNames}
        onSaved={async () => {
          await router.invalidate();
          // A new brand goes on to its first product; an edit stays on the page.
          if (brand === null) {
            await navigate({ to: "/fornecedor/painel/produtos" });
          }
        }}
      />
    </div>
  );
}
