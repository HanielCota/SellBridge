import { useQuery } from "@tanstack/react-query";
import { saveSignupRulesFn } from "@/features/signup-rules/signup-rules.functions";
import { signupRulesQueryOptions } from "@/features/signup-rules/signup-rules.queries";
import { SettingQueryState, SinceLine } from "./setting-parts";
import { RuleLine, switchConfirmLabel, switchQuestion, useConfirmedRule } from "./setting-rule";

const TITLE = "Regras de cadastro dos contratos";

/** What saving changes, one line each. */
function consequenceLines(enabled: boolean): string[] {
  if (enabled) {
    return [
      "Fornecedor novo que for MEI é recusado na hora, com o motivo no painel dele.",
      "A conta de recebimento de fornecedor novo só abre no CNPJ.",
      "Quem já está cadastrado continua como está.",
    ];
  }
  return ["O cadastro volta a aceitar fornecedor MEI e conta de recebimento no CPF."];
}

function SignupRule({ since }: { since: string | Date | null }) {
  const enabled = since !== null;
  const rule = useConfirmedRule<boolean>({
    save: async (next) => await saveSignupRulesFn({ data: { enabled: next } }),
    queryKey: signupRulesQueryOptions().queryKey,
    savedMessage: (next) =>
      next
        ? "Ligada: fornecedor novo precisa ser ME, EPP ou maior."
        : "Desligada: o cadastro volta a aceitar fornecedor MEI.",
  });
  return (
    <>
      <RuleLine
        title={TITLE}
        description="Fornecedor novo precisa ser empresa ME, EPP ou maior; MEI é recusado na hora e a conta de recebimento só abre no CNPJ. Ligue quando os contratos estiverem assinados."
        on={enabled}
        switchDisabled={rule.save.isPending}
        meta={<SinceLine label="Ligada" since={since} />}
        onToggle={(next) =>
          rule.ask({
            value: next,
            previous: enabled,
            title: switchQuestion(TITLE, next),
            confirmLabel: switchConfirmLabel(next),
            lines: consequenceLines(next),
          })
        }
      />
      {rule.dialog}
    </>
  );
}

/**
 * Admin: the sign-up rules the supplier and reseller contracts ask for. Off until the lawyer
 * signs off the contracts; it only changes who can sign up from then on, never who already did.
 */
export function SignupRulesCard() {
  const query = useQuery(signupRulesQueryOptions());
  if (query.data === undefined) {
    return (
      <div className="p-5">
        <SettingQueryState query={query} skeletonClassName="h-16 rounded-xl" />
      </div>
    );
  }
  return <SignupRule since={query.data} />;
}
