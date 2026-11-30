import { dispatchCutoffSettingsSchema } from "@sellbridge/shared/dispatch-cutoff";
import { useQuery } from "@tanstack/react-query";
import { useId, useState } from "react";
import { Input } from "@/components/ui/input";
import {
  type CutoffChoice,
  cutoffConsequence,
} from "@/features/dispatch-cutoff/cutoff-consequence";
import { saveDispatchCutoffFn } from "@/features/dispatch-cutoff/dispatch-cutoff.functions";
import { dispatchCutoffQueryOptions } from "@/features/dispatch-cutoff/dispatch-cutoff.queries";
import { SettingQueryState, SinceLine } from "./setting-parts";
import {
  RuleLine,
  switchConfirmLabel,
  switchQuestion,
  useConfirmedRule,
  useRuleSave,
} from "./setting-rule";

type CutoffView = Awaited<
  ReturnType<
    typeof import("@/features/dispatch-cutoff/dispatch-cutoff.functions").getDispatchCutoffFn
  >
>;

type TimeField = "mercadoLivre" | "shopee" | "tiktokShop";

const TIME_FIELDS: readonly { key: TimeField; label: string }[] = [
  { key: "mercadoLivre", label: "Mercado Livre" },
  { key: "shopee", label: "Shopee" },
  { key: "tiktokShop", label: "TikTok Shop" },
];

const TITLE = "Prazo de postagem pelo horário de corte";

function choiceOf(view: CutoffView): CutoffChoice {
  return {
    enabled: view.enabled,
    mercadoLivre: view.mercadoLivre,
    shopee: view.shopee,
    tiktokShop: view.tiktokShop,
  };
}

/** What is wrong with each typed time, said next to it; empty when all are fine. */
function timeErrors(choice: CutoffChoice): Partial<Record<TimeField, string>> {
  const result = dispatchCutoffSettingsSchema.safeParse(choice);
  if (result.success) {
    return {};
  }
  return Object.fromEntries(
    result.error.issues.map((issue) => [String(issue.path[0]), issue.message]),
  );
}

/** The consequence copy is written for a "Salvar" button; the dialog says when it applies. */
function withoutSavePrefix(line: string | null): string[] {
  if (line === null) {
    return [];
  }
  const text = line.replace(/^Ao salvar: /, "");
  return [text.charAt(0).toUpperCase() + text.slice(1)];
}

function savedMessage(saved: CutoffChoice): string {
  return saved.enabled
    ? "Salvo: o prazo pelo horário de corte está ligado."
    : "Salvo: o prazo pelo horário de corte está desligado.";
}

function TimeInput(props: {
  label: string;
  value: string;
  error: string | undefined;
  disabled: boolean;
  onChange: (value: string) => void;
  onCommit: () => void;
}) {
  const inputId = useId();
  const errorId = `${inputId}-error`;
  return (
    <div className="grid gap-1.5">
      <label htmlFor={inputId} className="text-footnote font-medium">
        {props.label}
      </label>
      <Input
        id={inputId}
        type="time"
        className="w-32"
        value={props.value}
        disabled={props.disabled}
        aria-invalid={props.error === undefined ? undefined : true}
        aria-describedby={props.error === undefined ? undefined : errorId}
        onChange={(event) => props.onChange(event.target.value)}
        onBlur={props.onCommit}
      />
      {props.error === undefined ? null : (
        <p id={errorId} role="alert" className="text-footnote text-destructive">
          {props.error}
        </p>
      )}
    </div>
  );
}

/** The times save when the field is left, with "Desfazer" in the toast; no "Salvar" button. */
function CutoffTimes({ view }: { view: CutoffView }) {
  const save = useRuleSave<CutoffChoice>({
    save: async (next) => await saveDispatchCutoffFn({ data: next }),
    queryKey: dispatchCutoffQueryOptions().queryKey,
    savedMessage: () => "Salvo: horário de corte atualizado.",
  });
  const saved = choiceOf(view);
  const [choice, setChoice] = useState<CutoffChoice>(saved);
  const errors = timeErrors(choice);
  const commit = (field: TimeField) => {
    if (errors[field] !== undefined || choice[field] === saved[field]) {
      return;
    }
    save.mutate({ value: { ...saved, [field]: choice[field] }, previous: saved });
  };
  return (
    <div className="grid gap-2 pt-1">
      <div className="flex flex-wrap gap-3">
        {TIME_FIELDS.map((field) => (
          <TimeInput
            key={field.key}
            label={field.label}
            value={choice[field.key]}
            error={errors[field.key]}
            disabled={save.isPending}
            onChange={(value) => setChoice({ ...choice, [field.key]: value })}
            onCommit={() => commit(field.key)}
          />
        ))}
      </div>
      {view.enabled ? (
        <p className="max-w-2xl text-footnote text-muted-foreground">
          Um horário novo vale na hora também para os pedidos que já estão com o fornecedor.
        </p>
      ) : null}
    </div>
  );
}

function CutoffRule({ view }: { view: CutoffView }) {
  const rule = useConfirmedRule<CutoffChoice>({
    save: async (choice) => await saveDispatchCutoffFn({ data: choice }),
    queryKey: dispatchCutoffQueryOptions().queryKey,
    savedMessage,
  });
  const saved = choiceOf(view);
  return (
    <>
      <RuleLine
        title={TITLE}
        description="Para o pedido que chega sem data do marketplace: antes do horário de corte, é postado até o fim daquele dia útil; depois, até o fim do próximo. Sábado, domingo e feriado nacional não contam."
        on={view.enabled}
        switchDisabled={rule.save.isPending}
        meta={<SinceLine label="Ligada" since={view.since} />}
        onToggle={(next) => {
          const choice = { ...saved, enabled: next };
          rule.ask({
            value: choice,
            previous: saved,
            title: switchQuestion(TITLE, next),
            confirmLabel: switchConfirmLabel(next),
            lines: withoutSavePrefix(cutoffConsequence(saved, choice)),
          });
        }}
      >
        <CutoffTimes key={`${view.mercadoLivre}-${view.shopee}-${view.tiktokShop}`} view={view} />
      </RuleLine>
      {rule.dialog}
    </>
  );
}

/**
 * Admin: the cutoff time of each marketplace (contracts, 20/11/2026). It dates the posting of a
 * parcel the marketplace sent no date for; off until Guilherme turns it on.
 */
export function DispatchCutoffCard() {
  const query = useQuery(dispatchCutoffQueryOptions());
  if (query.data === undefined) {
    return (
      <div className="p-5">
        <SettingQueryState query={query} skeletonClassName="h-32 rounded-xl" />
      </div>
    );
  }
  return <CutoffRule view={query.data} />;
}
