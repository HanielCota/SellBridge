import type { ReactNode } from "react";
import { AdminPage } from "@/components/admin-console";
import { SupplierAreaTabs, type SupplierAreaView } from "./supplier-area-tabs";

/** The open tab names the page, so each view reads as its own screen. */
const TITLES: Readonly<Record<SupplierAreaView, string>> = {
  "products-review": "Produtos em análise",
  approval: "Cadastros em análise",
  all: "Fornecedores",
  "no-panel": "Fornecedores sem painel",
};

const DESCRIPTIONS: Readonly<Record<SupplierAreaView, string>> = {
  "products-review":
    "Produtos que os fornecedores enviaram. Aprove ou reprove do mais antigo ao mais novo.",
  approval: "Cadastros que a conferência automática não aprovou. Confira o CNPJ e decida.",
  all: "Todos os fornecedores da plataforma, com situação, recebimento e acesso ao painel.",
  "no-panel":
    "Fornecedores ativos que recebem os pedidos só por link. Convide cada um para o painel.",
};

/**
 * One header for every view of the supplier area (the two review queues and the lists), so
 * moving between them only swaps the content under the tabs.
 */
export function SupplierAreaPage({
  view,
  withoutPanel,
  children,
}: {
  view: SupplierAreaView;
  withoutPanel?: number;
  children: ReactNode;
}) {
  return (
    <AdminPage
      title={TITLES[view]}
      description={DESCRIPTIONS[view]}
      tabs={
        <SupplierAreaTabs
          current={view}
          {...(withoutPanel === undefined ? {} : { withoutPanel })}
        />
      }
    >
      {children}
    </AdminPage>
  );
}
