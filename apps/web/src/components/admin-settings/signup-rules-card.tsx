import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { toast } from "sonner";
import { AdminPanel, AdminStatus } from "@/components/admin-console";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { saveSignupRulesFn } from "@/features/signup-rules/signup-rules.functions";
import { signupRulesQueryOptions } from "@/features/signup-rules/signup-rules.queries";
import { errorMessage } from "@/lib/errors";
import { SaveConsequence, SettingQueryState, SinceLine } from "./setting-parts";

function useSaveSignupRules() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (enabled: boolean) => saveSignupRulesFn({ data: { enabled } }),
    onSuccess: async (since) => {
      toast.success(
        since === null
          ? "Desligado: o cadastro volta a aceitar fornecedor MEI e conta de recebimento no CPF."
          : "Ligado: fornecedor novo precisa ser ME, EPP ou maior.",
      );
      await queryClient.invalidateQueries({ queryKey: signupRulesQueryOptions().queryKey });
    },
    onError: (error) => toast.error(errorMessage(error), { id: "action-error" }),
  });
}

/** What saving changes, written before the click. */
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

function SignupRulesForm({ storedEnabled }: { storedEnabled: boolean }) {
  const switchId = useId();
  const [enabled, setEnabled] = useState(storedEnabled);
  const save = useSaveSignupRules();
  const changed = enabled !== storedEnabled;
  return (
    <div className="grid gap-4">
      <div className="flex min-h-11 items-center gap-3">
        <Switch id={switchId} checked={enabled} onCheckedChange={setEnabled} />
        <label htmlFor={switchId} className="text-sm font-medium">
          Aplicar as regras de cadastro dos contratos
        </label>
      </div>
      {changed ? <SaveConsequence lines={consequenceLines(enabled)} /> : null}
      <div>
        <Button
          variant="secondary"
          disabled={!changed || save.isPending}
          onClick={() => save.mutate(enabled)}
        >
          {save.isPending ? "Salvando…" : "Salvar"}
        </Button>
      </div>
    </div>
  );
}

/**
 * Admin: the sign-up rules the supplier and reseller contracts ask for. Off until the lawyer
 * signs off the contracts; it only changes who can sign up from then on, never who already did.
 */
export function SignupRulesCard() {
  const query = useQuery(signupRulesQueryOptions());
  const since = query.data ?? null;
  const status =
    query.data === undefined ? undefined : (
      <AdminStatus
        tone={since === null ? "neutral" : "success"}
        label={since === null ? "Desligado" : "Ligado"}
      />
    );
  return (
    <AdminPanel
      title="Regras de cadastro dos contratos"
      label="Regras de cadastro dos contratos"
      description="Ligue quando os contratos estiverem assinados."
      actions={status}
    >
      <div className="grid gap-4">
        <p className="text-sm text-muted-foreground">
          Ligado, fornecedor novo precisa ser empresa ME, EPP ou maior: MEI é recusado na hora e a
          conta de recebimento só abre no CNPJ. Quem já está cadastrado continua como está.
        </p>
        <SinceLine label="Ligado" since={since} />
        <SettingQueryState query={query} skeletonClassName="h-11 rounded-xl" />
        {query.data === undefined ? null : (
          <SignupRulesForm key={String(query.data)} storedEnabled={query.data !== null} />
        )}
      </div>
    </AdminPanel>
  );
}
