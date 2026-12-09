import type { BillingHolder } from "@sellbridge/database/repositories";
import { Link, useRouter } from "@tanstack/react-router";
import { useState } from "react";
import { PageHeader } from "@/components/layout/page-header";
import { HolderForm } from "@/components/onboarding/holder-form";
import { Button } from "@/components/ui/button";

/**
 * "Meu cadastro" once the details are saved: one column, the way to the stores' suppliers first,
 * then the account's data in titled groups (Titular, Empresa, Endereço).
 */
export function EditOnboardingProfile({ holder }: { holder: BillingHolder }) {
  const router = useRouter();
  const [savedHolder, setSavedHolder] = useState(false);
  return (
    <div className="mx-auto w-full max-w-3xl space-y-6">
      <PageHeader title="Meu cadastro" />
      <StoreSuppliersPointer />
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

/** The suppliers live on each store now: the way to them, instead of a supplier of the account. */
function StoreSuppliersPointer() {
  return (
    <section
      aria-labelledby="store-suppliers"
      className="surface-card flex flex-wrap items-center gap-4 rounded-3xl bg-card p-5 sm:p-6"
    >
      <div className="min-w-0 flex-1 space-y-1">
        <h2 id="store-suppliers" className="section-title">
          Seus fornecedores
        </h2>
        <p className="text-sm text-muted-foreground">
          Cada loja tem os próprios fornecedores. Escolha ou troque na página Lojas.
        </p>
      </div>
      <Button asChild variant="secondary">
        <Link to="/lojas">Abrir Lojas</Link>
      </Button>
    </section>
  );
}
