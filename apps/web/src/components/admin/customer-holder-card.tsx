import { AdminFacts, AdminPanel, AdminStatus } from "@/components/admin-console";
import { SupplierLogo } from "@/components/suppliers/supplier-logo";

interface StarterSupplier {
  name: string;
  logoUrl: string | null;
  city: string;
  state: string;
}

function StarterSupplierValue({ supplier }: { supplier: StarterSupplier | null }) {
  if (supplier === null) {
    return <AdminStatus tone="warning" label="Não escolhido" />;
  }
  return (
    <span className="flex min-w-0 items-center gap-2">
      <SupplierLogo name={supplier.name} logoUrl={supplier.logoUrl} />
      <span className="min-w-0">
        <span className="block truncate">{supplier.name}</span>
        <span className="block truncate text-footnote font-normal text-muted-foreground">
          {supplier.city} - {supplier.state}
        </span>
      </span>
    </span>
  );
}

/**
 * What the customer filled in during onboarding. The team only sees whether name and CPF were
 * informed, never the CPF itself; changing them is the customer's call.
 */
export function CustomerHolderCard({
  hasHolder,
  starterSupplier,
}: {
  hasHolder: boolean;
  starterSupplier: StarterSupplier | null;
}) {
  return (
    <AdminPanel title="Cadastro" description="O que o cliente preencheu ao criar a conta.">
      <AdminFacts
        facts={[
          {
            key: "holder",
            label: "Nome e CPF",
            value: hasHolder ? (
              <AdminStatus tone="success" label="CPF informado" />
            ) : (
              <AdminStatus tone="warning" label="CPF pendente" />
            ),
          },
          {
            key: "starter-supplier",
            label: "Fornecedor do cadastro",
            value: <StarterSupplierValue supplier={starterSupplier} />,
          },
        ]}
      />
    </AdminPanel>
  );
}
