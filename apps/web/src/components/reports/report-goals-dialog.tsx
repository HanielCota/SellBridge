import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { TextField } from "@/components/form/form-field";
import { GraphUpIcon } from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import {
  goalConflicts,
  goalFieldText,
  readGoalField,
  REPORT_GOALS,
  type ReportGoal,
  type ReportGoalEntry,
  type ReportGoalMetric,
} from "@/features/reports/report-goals";
import { saveReportGoals } from "@/features/reports/report-goals.functions";
import { reportGoalsQueryOptions } from "@/features/reports/report-goals.queries";
import { maskCurrencyInput } from "@/lib/currency-mask";
import { errorMessage } from "@/lib/errors";

type GoalFields = Record<ReportGoalMetric, string>;

const UNIT_SUFFIX: Record<ReportGoalEntry["unit"], string> = {
  count: "",
  cents: " (R$)",
  rate: " (%)",
};

const INPUT_MODE: Record<ReportGoalEntry["unit"], "numeric" | "decimal"> = {
  count: "numeric",
  cents: "numeric",
  rate: "decimal",
};

const FLOOR_GOALS = REPORT_GOALS.filter((goal) => goal.kind === "min");
const CEILING_GOALS = REPORT_GOALS.filter((goal) => goal.kind === "max");

function fieldsOf(goals: readonly ReportGoal[]): GoalFields {
  const saved = new Map(goals.map((goal) => [goal.metric, goal.value]));
  const fields = emptyFields();
  for (const definition of REPORT_GOALS) {
    const value = saved.get(definition.metric);
    fields[definition.metric] = value === undefined ? "" : goalFieldText(definition.unit, value);
  }
  return fields;
}

function emptyFields(): GoalFields {
  return {
    orders: "",
    revenue: "",
    profit: "",
    margin: "",
    ticket: "",
    cancelled: "",
    returned: "",
    cost_pending: "",
  };
}

function GoalField({
  definition,
  value,
  problem,
  onChange,
}: {
  definition: ReportGoalEntry;
  value: string;
  problem: string | undefined;
  onChange: (value: string) => void;
}) {
  return (
    <TextField
      id={`goal-${definition.metric}`}
      label={`${definition.label}${UNIT_SUFFIX[definition.unit]}`}
      value={value}
      errors={problem === undefined ? [] : [problem]}
      onValueChange={(typed) =>
        onChange(definition.unit === "cents" ? maskCurrencyInput(typed) : typed)
      }
      inputMode={INPUT_MODE[definition.unit]}
      autoComplete="off"
      placeholder={`Ex.: ${definition.example}`}
    />
  );
}

function GoalGroup({
  title,
  note,
  goals,
  fields,
  problems,
  onChange,
}: {
  title: string;
  note: string;
  goals: readonly ReportGoalEntry[];
  fields: GoalFields;
  problems: ReadonlyMap<ReportGoalMetric, string>;
  onChange: (metric: ReportGoalMetric, value: string) => void;
}) {
  return (
    <fieldset className="min-w-0 space-y-3">
      <legend className="text-sm font-semibold">{title}</legend>
      <p className="-mt-1 text-sm text-muted-foreground">{note}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        {goals.map((definition) => (
          <GoalField
            key={definition.metric}
            definition={definition}
            value={fields[definition.metric]}
            problem={problems.get(definition.metric)}
            onChange={(value) => onChange(definition.metric, value)}
          />
        ))}
      </div>
    </fieldset>
  );
}

/** Every goal typed, and what to fix: a field's own problem first, then a clash with another. */
function readAll(fields: GoalFields): {
  goals: ReportGoal[];
  problems: Map<ReportGoalMetric, string>;
} {
  const goals: ReportGoal[] = [];
  const problems = new Map<ReportGoalMetric, string>();
  for (const definition of REPORT_GOALS) {
    const result = readGoalField(definition, fields[definition.metric]);
    if (result.problem !== null) {
      problems.set(definition.metric, result.problem);
    }
    if (result.goal !== null) {
      goals.push(result.goal);
    }
  }
  for (const [metric, problem] of goalConflicts(goals)) {
    if (!problems.has(metric)) {
      problems.set(metric, problem);
    }
  }
  return { goals, problems };
}

function GoalsForm({ saved, onDone }: { saved: readonly ReportGoal[]; onDone: () => void }) {
  const queryClient = useQueryClient();
  const [fields, setFields] = useState<GoalFields>(() => fieldsOf(saved));
  const { goals, problems } = readAll(fields);
  const hasProblem = problems.size > 0;
  const mutation = useMutation({
    mutationFn: () => saveReportGoals({ data: { goals } }),
    onError: (error) => toast.error(errorMessage(error)),
    onSuccess: async () => {
      toast.success("Metas salvas. Cada indicador do relatório já mostra se está na meta.");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["report-goals"] }),
        queryClient.invalidateQueries({ queryKey: ["seller-report"] }),
      ]);
      onDone();
    },
  });
  const change = (metric: ReportGoalMetric, value: string) =>
    setFields((current) => ({ ...current, [metric]: value }));
  return (
    <form
      noValidate
      className="min-w-0 space-y-6"
      onSubmit={(event) => {
        event.preventDefault();
        if (hasProblem || mutation.isPending) {
          return;
        }
        mutation.mutate();
      }}
    >
      <GoalGroup
        title="Quanto você quer alcançar no mês"
        note="Pelo menos este valor. Num período com datas escolhidas, só a margem aparece."
        goals={FLOOR_GOALS}
        fields={fields}
        problems={problems}
        onChange={change}
      />
      <GoalGroup
        title="O máximo que você aceita"
        note="No máximo esta porcentagem dos pedidos."
        goals={CEILING_GOALS}
        fields={fields}
        problems={problems}
        onChange={change}
      />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancelar
        </Button>
        <Button type="submit" disabled={hasProblem || mutation.isPending}>
          {mutation.isPending ? "Salvando…" : "Salvar metas"}
        </Button>
      </DialogFooter>
    </form>
  );
}

function GoalsBody({ onDone }: { onDone: () => void }) {
  const query = useQuery(reportGoalsQueryOptions());
  if (query.isError) {
    return (
      <p role="alert" className="text-sm text-destructive">
        Não deu para carregar suas metas. Feche e abra de novo.
      </p>
    );
  }
  if (query.data === undefined) {
    return <Skeleton className="h-96 rounded-2xl" aria-label="Carregando suas metas" />;
  }
  return <GoalsForm saved={query.data} onDone={onDone} />;
}

/** "Metas" on the sales report's Indicadores card: the reseller's goals, judged on each row. */
export function ReportGoalsButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" className="print:hidden" onClick={() => setOpen(true)}>
        <Icon icon={GraphUpIcon} aria-hidden="true" />
        Metas
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[calc(100dvh-2rem)] gap-5 overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle className="text-lg">Metas do relatório</DialogTitle>
            <DialogDescription>
              Deixe em branco o que não quiser acompanhar. As metas valem para todos os meses até
              você mudar.
            </DialogDescription>
          </DialogHeader>
          {open ? <GoalsBody onDone={() => setOpen(false)} /> : null}
        </DialogContent>
      </Dialog>
    </>
  );
}
