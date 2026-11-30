import {
  ANSWER_BUSINESS_DAYS_MAX,
  ANSWER_BUSINESS_DAYS_MIN,
} from "@sellbridge/shared/return-policy";
import { useQuery } from "@tanstack/react-query";
import { useId } from "react";
import { saveReturnAnswerDaysFn } from "@/features/returns/returns.functions";
import { returnAnswerDaysQueryOptions } from "@/features/returns/returns.queries";
import { SettingQueryState } from "./setting-parts";
import { RuleLine, useRuleSave } from "./setting-rule";

const DAY_CHOICES = Array.from(
  { length: ANSWER_BUSINESS_DAYS_MAX - ANSWER_BUSINESS_DAYS_MIN + 1 },
  (_, index) => ANSWER_BUSINESS_DAYS_MIN + index,
);

function daysLabel(days: number): string {
  return days === 1 ? "1 dia útil" : `${days} dias úteis`;
}

/** A tap saves the new deadline at once; the toast offers to go back. */
function DaysChoice({ saved }: { saved: number }) {
  const name = useId();
  const save = useRuleSave<number>({
    save: async (businessDays) => await saveReturnAnswerDaysFn({ data: { businessDays } }),
    queryKey: returnAnswerDaysQueryOptions().queryKey,
    savedMessage: (days) => `Prazo salvo: ${daysLabel(days)} para as próximas devoluções.`,
  });
  return (
    <fieldset className="pt-1">
      <legend className="sr-only">Prazo do fornecedor</legend>
      <div className="flex flex-wrap gap-2">
        {DAY_CHOICES.map((choice) => (
          <label
            key={choice}
            className="flex h-11 min-w-24 cursor-pointer items-center justify-center rounded-xl bg-muted px-3 text-sm text-foreground transition-colors has-checked:bg-selected has-checked:font-medium has-checked:text-selected-foreground has-focus-visible:ring-4 has-focus-visible:ring-ring/30 has-disabled:cursor-wait"
          >
            <input
              type="radio"
              name={name}
              value={choice}
              checked={saved === choice}
              disabled={save.isPending}
              onChange={() => save.mutate({ value: choice, previous: saved })}
              className="sr-only"
            />
            {daysLabel(choice)}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/**
 * Admin: how long a supplier has to check a returned product when the marketplace gives no
 * review date. With one, the supplier always answers a day before it.
 */
export function ReturnAnswerDaysCard() {
  const query = useQuery(returnAnswerDaysQueryOptions());
  if (query.data === undefined) {
    return (
      <div className="p-5">
        <SettingQueryState query={query} skeletonClassName="h-16 rounded-xl" />
      </div>
    );
  }
  return (
    <RuleLine
      title="Prazo para o fornecedor conferir uma devolução"
      description="Quando o marketplace não dá data para a conferência. Sem resposta no prazo, vale o que o revendedor contou. Feriados ainda contam como dia útil."
      on={null}
    >
      <DaysChoice saved={query.data.businessDays} />
    </RuleLine>
  );
}
