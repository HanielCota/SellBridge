import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { toast } from "sonner";
import { AdminPanel, AdminStatus } from "@/components/admin-console";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { saveReceivingRulesFn } from "@/features/supplier-payments/receiving-rules.functions";
import { receivingRulesQueryOptions } from "@/features/supplier-payments/receiving-rules.queries";
import { errorMessage } from "@/lib/errors";
import { SaveConsequence, SettingQueryState, SinceLine } from "./setting-parts";

type ReceivingRulesView = Awaited<
  ReturnType<
    typeof import("@/features/supplier-payments/receiving-rules.functions").getReceivingRulesFn
  >
>;

interface Choice {
  requireReceivingAccount: boolean;
  paymentBeforePreparing: boolean;
}

function useSaveRules() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (choice: Choice) => saveReceivingRulesFn({ data: choice }),
    onSuccess: async (saved) => {
      toast.success(
        saved.requireReceivingAccount
          ? "Salvo: só vende quem tem a conta de recebimento aprovada."
          : "Salvo: as duas regras estão desligadas.",
      );
      await queryClient.invalidateQueries({ queryKey: receivingRulesQueryOptions().queryKey });
    },
    onError: (error) => toast.error(errorMessage(error), { id: "action-error" }),
  });
}

function suppliersPhrase(total: number): string {
  if (total === 1) {
    return "1 fornecedor ainda não tem";
  }
  return `${total} fornecedores ainda não têm`;
}

/** What saving changes, written before the click (only when something changes). */
function consequenceLines(view: ReceivingRulesView, choice: Choice): string[] {
  const lines: string[] = [];
  if (choice.requireReceivingAccount && !view.requireReceivingAccount) {
    lines.push(
      `${suppliersPhrase(view.suppliersWithoutAccount)} a conta aprovada: os produtos somem do catálogo e os pedidos novos esperam a conta. Os anúncios que já estão no ar continuam.`,
    );
  }
  if (choice.paymentBeforePreparing && !view.paymentBeforePreparing) {
    lines.push(
      "Pedidos novos só são aceitos depois que o revendedor paga o fornecedor pelo Asaas.",
    );
  }
  if (!choice.requireReceivingAccount && view.requireReceivingAccount) {
    lines.push("Fornecedores sem conta voltam ao catálogo e os pedidos parados seguem.");
  }
  if (!choice.paymentBeforePreparing && view.paymentBeforePreparing) {
    lines.push("Os fornecedores voltam a aceitar pedidos antes do pagamento.");
  }
  return lines;
}

function RuleSwitch(props: {
  label: string;
  hint: string;
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
}) {
  const switchId = useId();
  return (
    <div className="grid gap-1">
      <div className="flex min-h-11 items-center gap-3">
        <Switch
          id={switchId}
          checked={props.checked}
          disabled={props.disabled}
          aria-describedby={`${switchId}-hint`}
          onCheckedChange={props.onChange}
        />
        <label htmlFor={switchId} className="text-sm font-medium">
          {props.label}
        </label>
      </div>
      <p id={`${switchId}-hint`} className="ps-14 text-footnote text-muted-foreground">
        {props.hint}
      </p>
    </div>
  );
}

function RulesForm({ view }: { view: ReceivingRulesView }) {
  const [choice, setChoice] = useState<Choice>({
    requireReceivingAccount: view.requireReceivingAccount,
    paymentBeforePreparing: view.paymentBeforePreparing,
  });
  const save = useSaveRules();
  const changed =
    choice.requireReceivingAccount !== view.requireReceivingAccount ||
    choice.paymentBeforePreparing !== view.paymentBeforePreparing;
  // Turning off always works; turning on needs Asaas configured on the server.
  const cannotTurnOn = !view.asaasAvailable;
  return (
    <div className="grid gap-4">
      {cannotTurnOn ? (
        <p className="text-sm">
          O Asaas ainda não está ligado no SellBridge. As regras só podem ser ligadas depois disso.
        </p>
      ) : null}
      <RuleSwitch
        label="Exigir conta de recebimento para vender"
        hint="Só vende quem tem a conta Asaas aprovada. Sem ela, os produtos do fornecedor não aparecem e os pedidos novos esperam."
        checked={choice.requireReceivingAccount}
        disabled={cannotTurnOn && !choice.requireReceivingAccount}
        onChange={(checked) =>
          setChoice({
            requireReceivingAccount: checked,
            paymentBeforePreparing: checked && choice.paymentBeforePreparing,
          })
        }
      />
      <RuleSwitch
        label="Pagamento antes de preparar"
        hint={
          choice.requireReceivingAccount
            ? "O fornecedor só aceita, separa e despacha depois que o revendedor paga pelo Asaas. Os prazos dele contam a partir do pagamento."
            : "Ligue antes “Exigir conta de recebimento para vender”: sem a conta, o revendedor não tem como pagar."
        }
        checked={choice.paymentBeforePreparing}
        disabled={
          !choice.requireReceivingAccount || (cannotTurnOn && !choice.paymentBeforePreparing)
        }
        onChange={(checked) => setChoice({ ...choice, paymentBeforePreparing: checked })}
      />
      {changed ? <SaveConsequence lines={consequenceLines(view, choice)} /> : null}
      <div>
        <Button
          variant="secondary"
          disabled={!changed || save.isPending}
          onClick={() => save.mutate(choice)}
        >
          {save.isPending ? "Salvando…" : "Salvar regras"}
        </Button>
      </div>
    </div>
  );
}

function RulesStatus({ view }: { view: ReceivingRulesView }) {
  if (view.paymentBeforePreparing) {
    return <AdminStatus tone="success" label="Pagamento antes de preparar" />;
  }
  if (view.requireReceivingAccount) {
    return <AdminStatus tone="success" label="Conta exigida" />;
  }
  return <AdminStatus tone="neutral" label="Desligadas" />;
}

/** Since when the strictest rule that is on counts. */
function RulesSince({ view }: { view: ReceivingRulesView }) {
  if (view.paymentBeforePreparing) {
    return (
      <SinceLine label="Pagamento antes de preparar" since={view.paymentBeforePreparingSince} />
    );
  }
  if (view.requireReceivingAccount) {
    return <SinceLine label="Conta exigida" since={view.receivingAccountSince} />;
  }
  return null;
}

/**
 * Admin: the two switches that make suppliers receive only through SellBridge (Guilherme,
 * 18/11/2026). Off until Asaas runs in production.
 */
export function ReceivingRulesCard() {
  const query = useQuery(receivingRulesQueryOptions());
  return (
    <AdminPanel
      title="Recebimento pelo SellBridge"
      label="Recebimento pelo SellBridge"
      description="Valem para todos os fornecedores."
      actions={query.data === undefined ? undefined : <RulesStatus view={query.data} />}
    >
      <div className="grid gap-4">
        <div className="grid gap-2 text-sm text-muted-foreground">
          <p>
            O fornecedor recebe pelo Asaas, com o dinheiro guardado até a entrega. Ligue as regras
            quando o Asaas estiver funcionando; pedidos encaminhados antes de ligar seguem como
            estavam.
          </p>
          <p>
            Não é a mesma chave de “Exigir conta de recebimento para aprovar”: aquela só vale para
            quem se cadastra sozinho.
          </p>
        </div>
        {query.data === undefined ? null : <RulesSince view={query.data} />}
        <SettingQueryState query={query} skeletonClassName="h-40 rounded-xl" />
        {query.data === undefined ? null : (
          <RulesForm
            key={`${query.data.requireReceivingAccount}-${query.data.paymentBeforePreparing}`}
            view={query.data}
          />
        )}
      </div>
    </AdminPanel>
  );
}
