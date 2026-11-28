import { CONTRACT_SIGNING_GRACE_DAYS } from "@sellbridge/shared/contract-documents";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useId, useState } from "react";
import { toast } from "sonner";
import { AdminPanel, AdminStatus } from "@/components/admin-console";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import type { ContractSigningSettingsView } from "@/features/contract-signing/contract-signing-settings.server";
import { saveContractSigningSettingsFn } from "@/features/contract-signing/contract-signing.functions";
import { contractSigningSettingsQueryOptions } from "@/features/contract-signing/contract-signing.queries";
import { errorMessage } from "@/lib/errors";
import { SaveConsequence, SettingQueryState, SinceLine } from "./setting-parts";

function useSaveSwitch() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (required: boolean) => saveContractSigningSettingsFn({ data: { required } }),
    onSuccess: async (saved) => {
      toast.success(
        saved.required
          ? "Salvo: a assinatura do contrato passou a ser pedida."
          : "Salvo: a assinatura do contrato está desligada.",
      );
      await queryClient.invalidateQueries({
        queryKey: contractSigningSettingsQueryOptions().queryKey,
      });
    },
    onError: (error) => toast.error(errorMessage(error), { id: "action-error" }),
  });
}

function profilesPhrase(total: number, one: string, many: string): string {
  return total === 1 ? `1 ${one}` : `${total} ${many}`;
}

/** What saving changes, written before the click. */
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

function SwitchForm({ view }: { view: ContractSigningSettingsView }) {
  const switchId = useId();
  const [required, setRequired] = useState(view.required);
  const save = useSaveSwitch();
  const changed = required !== view.required;
  return (
    <div className="grid gap-4">
      <div className="grid gap-1">
        <div className="flex min-h-11 items-center gap-3">
          <Switch
            id={switchId}
            checked={required}
            aria-describedby={`${switchId}-hint`}
            onCheckedChange={setRequired}
          />
          <label htmlFor={switchId} className="text-sm font-medium">
            Pedir a assinatura do contrato
          </label>
        </div>
        <p id={`${switchId}-hint`} className="ps-14 text-footnote text-muted-foreground">
          Revendedores e fornecedores leem o resumo, marcam cada ponto e assinam com um código
          enviado ao e-mail.
        </p>
      </div>
      {changed ? <SaveConsequence lines={consequenceLines(view, required)} /> : null}
      <div>
        <Button
          variant="secondary"
          disabled={!changed || save.isPending}
          onClick={() => save.mutate(required)}
        >
          {save.isPending ? "Salvando…" : "Salvar"}
        </Button>
      </div>
    </div>
  );
}

/** Admin: the switch that asks every profile to sign its contract (contracts, section 1). */
export function ContractSigningCard() {
  const query = useQuery(contractSigningSettingsQueryOptions());
  const since = query.data?.requiredSince ?? null;
  const status =
    query.data === undefined ? undefined : (
      <AdminStatus
        tone={since === null ? "neutral" : "success"}
        label={since === null ? "Desligada" : "Ligada"}
      />
    );
  return (
    <AdminPanel
      title="Assinatura do contrato"
      label="Assinatura do contrato"
      description="Revendedores e fornecedores assinam o contrato pelo painel."
      actions={status}
    >
      <div className="grid gap-4">
        <p className="text-sm text-muted-foreground">
          Veja os contratos:{" "}
          <Link to="/contrato/vendedor" target="_blank" className="underline underline-offset-2">
            contrato de vendedor
          </Link>{" "}
          e{" "}
          <Link to="/contrato/fornecedor" target="_blank" className="underline underline-offset-2">
            contrato de fornecedor
          </Link>
          .
        </p>
        <SinceLine label="Ligada" since={since} />
        <SettingQueryState query={query} skeletonClassName="h-32 rounded-xl" />
        {query.data === undefined ? null : (
          <SwitchForm key={String(query.data.required)} view={query.data} />
        )}
      </div>
    </AdminPanel>
  );
}
