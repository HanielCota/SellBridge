import { useQuery } from "@tanstack/react-query";
import { requireReceivingAccountConsequence } from "@/features/supplier-approval/require-receiving-account-copy";
import { saveRequireReceivingAccountFn } from "@/features/supplier-approval/approval.functions";
import { requireReceivingAccountQueryOptions } from "@/features/supplier-approval/approval.queries";
import { SettingQueryState } from "./setting-parts";
import { RuleLine, switchConfirmLabel, switchQuestion, useConfirmedRule } from "./setting-rule";

const TITLE = "Exigir conta de recebimento para aprovar fornecedor novo";

interface RequirementView {
  required: boolean;
  asaasAvailable: boolean;
}

function RequirementRule({ view }: { view: RequirementView }) {
  const rule = useConfirmedRule<boolean>({
    save: async (required) => await saveRequireReceivingAccountFn({ data: { required } }),
    queryKey: requireReceivingAccountQueryOptions().queryKey,
    savedMessage: (required) =>
      required
        ? "Salvo: fornecedor novo só é aprovado com a conta de recebimento aprovada."
        : "Salvo: fornecedor novo é aprovado só com o CNPJ ativo.",
  });
  // Turning off always works; turning on needs Asaas configured on the server.
  const lockedReason =
    view.asaasAvailable || view.required
      ? null
      : "O Asaas ainda não está ligado no SellBridge. Esta regra só pode ser ligada depois disso.";
  return (
    <>
      <RuleLine
        title={TITLE}
        description="Hoje basta o CNPJ ativo na Receita. Ligada, quem se cadastra sozinho também precisa da conta Asaas aprovada."
        on={view.required}
        money
        lockedReason={lockedReason}
        switchDisabled={rule.save.isPending}
        onToggle={(next) => {
          const line = requireReceivingAccountConsequence({ saved: view.required, chosen: next });
          rule.ask({
            value: next,
            previous: view.required,
            title: switchQuestion(TITLE, next),
            confirmLabel: switchConfirmLabel(next),
            lines: line === null ? [] : [line],
          });
        }}
      />
      {rule.dialog}
    </>
  );
}

/**
 * Admin: whether a supplier who signs up alone also needs an approved receiving account to be
 * approved. Off until Asaas runs in production; otherwise no new supplier would ever pass.
 */
export function RequireReceivingAccountCard() {
  const query = useQuery(requireReceivingAccountQueryOptions());
  if (query.data === undefined) {
    return (
      <div className="p-5">
        <SettingQueryState query={query} skeletonClassName="h-16 rounded-xl" />
      </div>
    );
  }
  return <RequirementRule view={query.data} />;
}
