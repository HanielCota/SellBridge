import {
  ANSWER_BUSINESS_DAYS_MAX,
  ANSWER_BUSINESS_DAYS_MIN,
} from "@sellbridge/shared/return-policy";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { toast } from "sonner";
import { AdminPanel, AdminStatus } from "@/components/admin-console";
import { Button } from "@/components/ui/button";
import { saveReturnAnswerDaysFn } from "@/features/returns/returns.functions";
import { returnAnswerDaysQueryOptions } from "@/features/returns/returns.queries";
import { errorMessage } from "@/lib/errors";
import { SettingQueryState } from "./setting-parts";

const DAY_CHOICES = Array.from(
  { length: ANSWER_BUSINESS_DAYS_MAX - ANSWER_BUSINESS_DAYS_MIN + 1 },
  (_, index) => ANSWER_BUSINESS_DAYS_MIN + index,
);

function daysLabel(days: number): string {
  return days === 1 ? "1 dia útil" : `${days} dias úteis`;
}

function DaysForm({ saved }: { saved: number }) {
  const name = useId();
  const queryClient = useQueryClient();
  const [days, setDays] = useState(saved);
  const save = useMutation({
    mutationFn: (businessDays: number) => saveReturnAnswerDaysFn({ data: { businessDays } }),
    onSuccess: async (result) => {
      toast.success(`Prazo salvo: ${daysLabel(result.businessDays)} para as próximas devoluções.`);
      await queryClient.invalidateQueries({ queryKey: returnAnswerDaysQueryOptions().queryKey });
    },
    onError: (error) => toast.error(errorMessage(error), { id: "action-error" }),
  });
  return (
    <div className="grid gap-4">
      <fieldset className="grid gap-2">
        <legend className="mb-1 text-sm font-medium">Prazo do fornecedor</legend>
        <div className="flex flex-wrap gap-2">
          {DAY_CHOICES.map((choice) => (
            <label
              key={choice}
              className="flex h-11 min-w-24 cursor-pointer items-center justify-center rounded-xl bg-muted px-3 text-sm text-foreground transition-colors has-checked:bg-selected has-checked:font-medium has-checked:text-selected-foreground has-focus-visible:ring-4 has-focus-visible:ring-ring/30"
            >
              <input
                type="radio"
                name={name}
                value={choice}
                checked={days === choice}
                onChange={() => setDays(choice)}
                className="sr-only"
              />
              {daysLabel(choice)}
            </label>
          ))}
        </div>
      </fieldset>
      <div>
        <Button
          variant="secondary"
          disabled={days === saved || save.isPending}
          onClick={() => save.mutate(days)}
        >
          {save.isPending ? "Salvando…" : "Salvar prazo"}
        </Button>
      </div>
    </div>
  );
}

/**
 * Admin: how long a supplier has to check a returned product when the marketplace gives no
 * review date. With one, the supplier always answers a day before it.
 */
export function ReturnAnswerDaysCard() {
  const query = useQuery(returnAnswerDaysQueryOptions());
  const status =
    query.data === undefined ? undefined : (
      <AdminStatus tone="info" label={daysLabel(query.data.businessDays)} />
    );
  return (
    <AdminPanel
      title="Prazo para o fornecedor conferir uma devolução"
      label="Prazo para o fornecedor conferir uma devolução"
      description="Quando o marketplace não dá data para a conferência."
      actions={status}
    >
      <div className="grid gap-4">
        <p className="text-sm text-muted-foreground">
          Vale para venda manual, outros canais e pacote que volta pelo revendedor. Com a data do
          Mercado Livre, o fornecedor responde até 1 dia antes dela. Sem resposta no prazo, vale o
          que o revendedor contou. Feriados ainda contam como dia útil.
        </p>
        <SettingQueryState query={query} skeletonClassName="h-24 rounded-xl" />
        {query.data === undefined ? null : (
          <DaysForm key={query.data.businessDays} saved={query.data.businessDays} />
        )}
      </div>
    </AdminPanel>
  );
}
