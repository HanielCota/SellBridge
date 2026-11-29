import type { BillingHolder, OnboardingProfile } from "@sellbridge/database/repositories";
import { Link, useRouter } from "@tanstack/react-router";
import { useState } from "react";
import { PageHeader } from "@/components/layout/page-header";
import { HolderForm } from "@/components/onboarding/holder-form";
import { SupplierLogo } from "@/components/suppliers/supplier-logo";
import { Button } from "@/components/ui/button";

/**
 * "Meu cadastro" once the setup is done: one column, the supplier first as a short row with the
 * way to change it, then the account's data in titled groups (Titular, Empresa, Endereço).
 */
export function EditOnboardingProfile({
  holder,
  profile,
}: {
  holder: BillingHolder;
  profile: OnboardingProfile;
}) {
  const router = useRouter();
  const [savedHolder, setSavedHolder] = useState(false);
  return (
    <div className="mx-auto w-full max-w-3xl space-y-6">
      <PageHeader title="Meu cadastro" />
      <ProductSourceSummary profile={profile} />
      <section
        aria-labelledby="holder-data"
        className="surface-card space-y-6 rounded-3xl bg-card p-5 sm:p-6"
      >
        <div className="space-y-1">
          <h2 id="holder-data" className="section-title">
            Seus dados
          </h2>
          <p className="text-sm text-muted-foreground">Vão nas notas fiscais e nas cobranças.</p>
        </div>
        <HolderForm
          holder={holder}
          submitLabel={savedHolder ? "Dados salvos" : "Salvar dados"}
          onSaved={async () => {
            await router.invalidate();
            setSavedHolder(true);
          }}
        />
      </section>
    </div>
  );
}

/** The supplier of the next store in one row: logo, name and place, and "Trocar". */
function ProductSourceSummary({ profile }: { profile: OnboardingProfile }) {
  const supplier = profile.starterSupplier;
  return (
    <section
      aria-labelledby="product-sources"
      className="surface-card space-y-4 rounded-3xl bg-card p-5 sm:p-6"
    >
      <h2 id="product-sources" className="section-title">
        Seu fornecedor
      </h2>
      <div className="flex flex-wrap items-center gap-4">
        {supplier === null ? (
          <p className="min-w-0 flex-1 text-sm text-muted-foreground">
            Você ainda não escolheu um fornecedor.
          </p>
        ) : (
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <SupplierLogo name={supplier.name} logoUrl={supplier.logoUrl} />
            <div className="min-w-0">
              <p className="truncate font-semibold">{supplier.name}</p>
              <p className="truncate text-sm text-muted-foreground">
                {supplier.niche} · {supplier.city} - {supplier.state}
              </p>
            </div>
          </div>
        )}
        <Button asChild variant="secondary">
          <Link to="/onboarding" search={{ step: "supplier" }}>
            {supplier === null ? "Escolher fornecedor" : "Trocar fornecedor"}
          </Link>
        </Button>
      </div>
      {supplier === null ? null : (
        <p className="text-footnote text-muted-foreground">
          A troca vale só para lojas novas. Suas lojas, anúncios e pedidos de hoje continuam como
          estão.
        </p>
      )}
    </section>
  );
}
