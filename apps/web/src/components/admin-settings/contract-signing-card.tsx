import { CONTRACT_SIGNING_GRACE_DAYS } from "@sellbridge/shared/contract-documents";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { ContractSigningSettingsView } from "@/features/contract-signing/contract-signing-settings.server";
import { saveContractSigningSettingsFn } from "@/features/contract-signing/contract-signing.functions";
import { contractSigningSettingsQueryOptions } from "@/features/contract-signing/contract-signing.queries";
import { SettingQueryState, SinceLine } from "./setting-parts";
import { RuleLine, switchConfirmLabel, switchQuestion, useConfirmedRule } from "./setting-rule";

const TITLE = "Assinatura do contrato";

function profilesPhrase(total: number, one: string, many: string): string {
  return total === 1 ? `1 ${one}` : `${total} ${many}`;
}

/** What saving changes, one line each. */
function consequenceLines(view: ContractSigningSettingsView, required: boolean): string[] {
  if (!required) {
    return [
      "Ninguém mais vê a tela de assinatura nem o aviso. As assinaturas já feitas ficam guardadas.",
    ];
  }
  const sellers = profilesPhrase(view.sellersWithoutSignature, "revendedor", "revendedores");
  const suppliers = profilesPhrase(view.suppliersWithoutSignature, "fornecedor", "fornecedores");
  return [
    "Quem criar conta a partir de agora assina antes de usar o painel.",
    `${sellers} e ${suppliers} sem assinatura ganham ${CONTRACT_SIGNING_GRACE_DAYS} dias, com um aviso no topo do painel.`,
    `Depois dos ${CONTRACT_SIGNING_GRACE_DAYS} dias, o revendedor só entra assinando; o fornecedor segue despachando, com os anúncios pausados.`,
  ];
}

const LINK_CLASSES = "underline underline-offset-2";

function ContractRule({ view }: { view: ContractSigningSettingsView }) {
  const rule = useConfirmedRule<boolean>({
    save: async (required) => await saveContractSigningSettingsFn({ data: { required } }),
    queryKey: contractSigningSettingsQueryOptions().queryKey,
    savedMessage: (required) =>
      required
        ? "Salvo: a assinatura do contrato passou a ser pedida."
        : "Salvo: a assinatura do contrato está desligada.",
  });
  return (
    <>
      <RuleLine
        title={TITLE}
        description={
          <>
            Revendedores e fornecedores leem o resumo, marcam cada ponto e assinam com um código
            enviado ao e-mail. Veja o{" "}
            <Link to="/contrato/vendedor" target="_blank" className={LINK_CLASSES}>
              contrato de vendedor
            </Link>{" "}
            e o{" "}
            <Link to="/contrato/fornecedor" target="_blank" className={LINK_CLASSES}>
              de fornecedor
            </Link>
            .
          </>
        }
        on={view.required}
        switchDisabled={rule.save.isPending}
        meta={<SinceLine label="Ligada" since={view.requiredSince} />}
        onToggle={(next) =>
          rule.ask({
            value: next,
            previous: view.required,
            title: switchQuestion(TITLE, next),
            confirmLabel: switchConfirmLabel(next),
            lines: consequenceLines(view, next),
          })
        }
      />
      {rule.dialog}
    </>
  );
}

/** Admin: the switch that asks every profile to sign its contract (contracts, section 1). */
export function ContractSigningCard() {
  const query = useQuery(contractSigningSettingsQueryOptions());
  if (query.data === undefined) {
    return (
      <div className="p-5">
        <SettingQueryState query={query} skeletonClassName="h-16 rounded-xl" />
      </div>
    );
  }
  return <ContractRule view={query.data} />;
}
