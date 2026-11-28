import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { toast } from "sonner";
import { AdminPanel, AdminStatus } from "@/components/admin-console";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { requireReceivingAccountConsequence } from "@/features/supplier-approval/require-receiving-account-copy";
import { saveRequireReceivingAccountFn } from "@/features/supplier-approval/approval.functions";
import { requireReceivingAccountQueryOptions } from "@/features/supplier-approval/approval.queries";
import { errorMessage } from "@/lib/errors";
import { SaveConsequence, SettingQueryState } from "./setting-parts";

interface RequirementView {
  required: boolean;
  asaasAvailable: boolean;
}

function useSaveRequirement() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (required: boolean) => saveRequireReceivingAccountFn({ data: { required } }),
    onSuccess: async (required) => {
      toast.success(
        required
          ? "Salvo: fornecedor novo só é aprovado com a conta de recebimento aprovada."
          : "Salvo: fornecedor novo é aprovado só com o CNPJ ativo.",
      );
      await queryClient.invalidateQueries({
        queryKey: requireReceivingAccountQueryOptions().queryKey,
      });
    },
    onError: (error) => toast.error(errorMessage(error), { id: "action-error" }),
  });
}

/** Like "Recebimento pelo SellBridge": the switch only marks, the button saves after "Ao salvar:". */
function RequirementForm({ view }: { view: RequirementView }) {
  const switchId = useId();
  const [chosen, setChosen] = useState(view.required);
  const save = useSaveRequirement();
  const consequence = requireReceivingAccountConsequence({ saved: view.required, chosen });
  // Turning off always works; turning on needs Asaas configured on the server.
  const cannotTurnOn = !view.asaasAvailable;
  return (
    <div className="grid gap-4">
      {cannotTurnOn ? (
        <p className="text-sm">
          O Asaas ainda não está ligado no SellBridge. Esta regra só pode ser ligada depois disso.
        </p>
      ) : null}
      <div className="flex min-h-11 items-center gap-3">
        <Switch
          id={switchId}
          checked={chosen}
          disabled={save.isPending || (cannotTurnOn && !chosen)}
          onCheckedChange={setChosen}
        />
        <label htmlFor={switchId} className="text-sm font-medium">
          Exigir conta de recebimento para aprovar
        </label>
      </div>
      <SaveConsequence lines={consequence === null ? [] : [consequence]} />
      <div>
        <Button
          variant="secondary"
          disabled={consequence === null || save.isPending}
          onClick={() => save.mutate(chosen)}
        >
          {save.isPending ? "Salvando…" : "Salvar regra"}
        </Button>
      </div>
    </div>
  );
}

/**
 * Admin: whether a supplier who signs up alone also needs an approved receiving account to be
 * approved. Off until Asaas runs in production; otherwise no new supplier would ever pass.
 */
export function RequireReceivingAccountCard() {
  const query = useQuery(requireReceivingAccountQueryOptions());
  const status =
    query.data === undefined ? undefined : (
      <AdminStatus
        tone={query.data.required ? "success" : "neutral"}
        label={query.data.required ? "Exige conta de recebimento" : "Só o CNPJ"}
      />
    );
  return (
    <AdminPanel
      title="Aprovação de fornecedor novo"
      label="Aprovação de fornecedor novo"
      description="Vale para quem se cadastra sozinho como fornecedor."
      actions={status}
    >
      <div className="grid gap-4">
        <p className="text-sm text-muted-foreground">
          Hoje basta o CNPJ ativo na Receita. Ligado, também precisa da conta de recebimento
          aprovada no Asaas. Ligue só quando o Asaas estiver funcionando: sem ele, nenhum fornecedor
          novo é aprovado.
        </p>
        <SettingQueryState query={query} skeletonClassName="h-11 rounded-xl" />
        {query.data === undefined ? null : (
          <RequirementForm key={String(query.data.required)} view={query.data} />
        )}
      </div>
    </AdminPanel>
  );
}
