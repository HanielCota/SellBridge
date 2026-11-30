import { useQuery } from "@tanstack/react-query";
import { saveReceivingRulesFn } from "@/features/supplier-payments/receiving-rules.functions";
import { receivingRulesQueryOptions } from "@/features/supplier-payments/receiving-rules.queries";
import {
  receivingConsequenceLines,
  type ReceivingState,
} from "@/features/admin-settings/receiving-consequence";
import { SettingQueryState, SinceLine } from "./setting-parts";
import { RuleLine, switchConfirmLabel, switchQuestion, useConfirmedRule } from "./setting-rule";

type ReceivingRulesView = Awaited<
  ReturnType<
    typeof import("@/features/supplier-payments/receiving-rules.functions").getReceivingRulesFn
  >
>;

type Choice = Omit<ReceivingState, "suppliersWithoutAccount">;

const ACCOUNT_RULE = "Exigir conta de recebimento para vender";
const PAYMENT_RULE = "Pagamento antes de preparar";
const NO_ASAAS =
  "O Asaas ainda não está ligado no SellBridge. Esta regra só pode ser ligada depois disso.";

function savedMessage(saved: Choice): string {
  if (saved.paymentBeforePreparing) {
    return "Salvo: o fornecedor só prepara depois do pagamento.";
  }
  return saved.requireReceivingAccount
    ? "Salvo: só vende quem tem a conta de recebimento aprovada."
    : "Salvo: as regras de recebimento estão desligadas.";
}

/** Turning on needs Asaas on the server; turning off always works. */
function noAsaasReason(view: ReceivingRulesView, on: boolean): string | null {
  return view.asaasAvailable || on ? null : NO_ASAAS;
}

function paymentLockReason(view: ReceivingRulesView): string | null {
  if (!view.requireReceivingAccount) {
    return `Ligue antes “${ACCOUNT_RULE}”: sem a conta, o revendedor não tem como pagar.`;
  }
  return noAsaasReason(view, view.paymentBeforePreparing);
}

function ReceivingRules({ view }: { view: ReceivingRulesView }) {
  const rule = useConfirmedRule<Choice>({
    save: async (choice) => await saveReceivingRulesFn({ data: choice }),
    queryKey: receivingRulesQueryOptions().queryKey,
    savedMessage,
  });
  const saved: Choice = {
    requireReceivingAccount: view.requireReceivingAccount,
    paymentBeforePreparing: view.paymentBeforePreparing,
  };
  const ask = (title: string, next: boolean, choice: Choice) =>
    rule.ask({
      value: choice,
      previous: saved,
      title: switchQuestion(title, next),
      confirmLabel: switchConfirmLabel(next),
      lines: receivingConsequenceLines(view, choice),
    });
  return (
    <>
      <RuleLine
        title={ACCOUNT_RULE}
        description="Só vende quem tem a conta Asaas aprovada. Sem ela, os produtos do fornecedor somem da loja e os pedidos novos esperam."
        on={view.requireReceivingAccount}
        money
        lockedReason={noAsaasReason(view, view.requireReceivingAccount)}
        switchDisabled={rule.save.isPending}
        meta={
          <SinceLine
            label="Ligada"
            since={view.requireReceivingAccount ? view.receivingAccountSince : null}
          />
        }
        onToggle={(next) =>
          ask(ACCOUNT_RULE, next, {
            requireReceivingAccount: next,
            paymentBeforePreparing: next && view.paymentBeforePreparing,
          })
        }
      />
      <RuleLine
        title={PAYMENT_RULE}
        description="O fornecedor só aceita, separa e despacha depois que o revendedor paga pelo Asaas. Os prazos dele contam a partir do pagamento."
        on={view.paymentBeforePreparing}
        money
        dependent
        lockedReason={paymentLockReason(view)}
        switchDisabled={rule.save.isPending}
        meta={
          <SinceLine
            label="Ligada"
            since={view.paymentBeforePreparing ? view.paymentBeforePreparingSince : null}
          />
        }
        onToggle={(next) => ask(PAYMENT_RULE, next, { ...saved, paymentBeforePreparing: next })}
      />
      {rule.dialog}
    </>
  );
}

/**
 * Admin: the two switches that make suppliers receive only through SellBridge (Guilherme,
 * 18/11/2026). Off until Asaas runs in production.
 */
export function ReceivingRulesCard() {
  const query = useQuery(receivingRulesQueryOptions());
  if (query.data === undefined) {
    return (
      <div className="p-5">
        <SettingQueryState query={query} skeletonClassName="h-32 rounded-xl" />
      </div>
    );
  }
  return <ReceivingRules view={query.data} />;
}
