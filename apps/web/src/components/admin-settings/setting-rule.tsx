import { useMutation, useQueryClient, type QueryKey } from "@tanstack/react-query";
import { useId, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { AdminStatus } from "@/components/admin-console";
import { ConfirmDialog } from "@/components/feedback/confirm-dialog";
import { Icon } from "@/components/icons/icon";
import { LockKeyholeIcon } from "@/components/icons/solar";
import { Switch } from "@/components/ui/switch";
import { errorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";

/** "Ligada" or "Desligada", and "Dinheiro" on the rules that move money. */
export function RulePills({ on, money = false }: { on: boolean | null; money?: boolean }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5 align-middle">
      {on === null ? null : (
        <AdminStatus tone={on ? "success" : "neutral"} label={on ? "Ligada" : "Desligada"} />
      )}
      {money ? <AdminStatus tone="warning" label="Dinheiro" dot={false} /> : null}
    </span>
  );
}

interface RuleLineProps {
  title: string;
  /** One sentence: what happens while the rule is on. */
  description: ReactNode;
  /** null for a rule that is a value, not a switch. */
  on: boolean | null;
  money?: boolean;
  /** "Ligada desde 18/11/2026 14:00"; under the sentence. */
  meta?: ReactNode;
  /** Depends on the rule above: indented under it. */
  dependent?: boolean;
  /** Why the switch cannot be turned now, written instead of a dead control. */
  lockedReason?: string | null;
  switchDisabled?: boolean;
  onToggle?: (next: boolean) => void;
  /** A value the rule holds (times, days), under the sentence. */
  children?: ReactNode;
}

/** One rule of the platform: the name, the state, one sentence and the switch on the right. */
export function RuleLine(props: RuleLineProps) {
  const id = useId();
  const locked = props.lockedReason !== undefined && props.lockedReason !== null;
  return (
    <div
      className={cn(
        "flex items-start justify-between gap-4 px-5 py-4",
        props.dependent === true && "ms-6 border-s-2 border-border ps-5",
      )}
    >
      <div className="min-w-0 space-y-1.5">
        <h3 className="text-sm font-semibold">
          <span id={`${id}-title`} className="me-2">
            {props.title}
          </span>
          <RulePills on={props.on} money={props.money === true} />
        </h3>
        <p id={`${id}-text`} className="max-w-2xl text-sm text-muted-foreground">
          {props.description}
        </p>
        {props.children}
        {locked ? (
          <p className="flex max-w-2xl items-start gap-1.5 text-footnote text-muted-foreground">
            <Icon icon={LockKeyholeIcon} className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
            {props.lockedReason}
          </p>
        ) : null}
        {props.meta}
      </div>
      {props.on === null || props.onToggle === undefined ? null : (
        <Switch
          className="mt-0.5 shrink-0"
          checked={props.on}
          disabled={locked || props.switchDisabled === true}
          aria-labelledby={`${id}-title`}
          aria-describedby={`${id}-text`}
          onCheckedChange={props.onToggle}
        />
      )}
    </div>
  );
}

/** The rules of one topic, in one surface, divided by lines; the topic section names it. */
export function RuleGroup({ children }: { children: ReactNode }) {
  return (
    <div className="surface-card divide-y divide-border overflow-hidden rounded-3xl bg-card">
      {children}
    </div>
  );
}

interface RuleSaveOptions<TValue> {
  save: (value: TValue) => Promise<unknown>;
  queryKey: QueryKey;
  /** The toast after saving, in the team's words. */
  savedMessage: (value: TValue) => string;
}

/** Long enough to read the toast and reach "Desfazer". */
const UNDO_TOAST_DURATION_IN_MS = 10_000;

interface SaveRequest<TValue> {
  value: TValue;
  /** What "Desfazer" goes back to; null on the undo itself. */
  previous: TValue | null;
}

/**
 * Saves a rule and offers "Desfazer" in the toast: the undo puts the previous value back
 * without asking again, since it returns to what was in force a moment ago.
 */
export function useRuleSave<TValue>({ save, queryKey, savedMessage }: RuleSaveOptions<TValue>) {
  const queryClient = useQueryClient();
  const mutation = useMutation({
    mutationFn: async (request: SaveRequest<TValue>) => await save(request.value),
    onSuccess: async (_saved, request) => {
      const { previous } = request;
      toast.success(
        savedMessage(request.value),
        previous === null
          ? { id: "rule-undone" }
          : {
              id: "rule-saved",
              duration: UNDO_TOAST_DURATION_IN_MS,
              action: {
                label: "Desfazer",
                onClick: () => mutation.mutate({ value: previous, previous: null }),
              },
            },
      );
      await queryClient.invalidateQueries({ queryKey });
    },
    onError: (error) => toast.error(errorMessage(error), { id: "action-error" }),
  });
  return mutation;
}

export interface RuleConfirmation<TValue> {
  value: TValue;
  previous: TValue;
  /** "Ligar “Assinatura do contrato”?" */
  title: string;
  confirmLabel: string;
  /** What happens the moment it is saved, one line each. */
  lines: readonly string[];
}

/**
 * A switch turns only after the consequence is read: the dialog lists what happens, the
 * confirm saves at once (no "Salvar" button) and the toast offers to undo.
 */
export function useConfirmedRule<TValue>(options: RuleSaveOptions<TValue>) {
  const save = useRuleSave(options);
  const [asked, setAsked] = useState<RuleConfirmation<TValue> | null>(null);
  const dialog = (
    <ConfirmDialog
      open={asked !== null}
      onOpenChange={(open) => (open ? undefined : setAsked(null))}
      title={asked?.title ?? ""}
      description="Na hora em que você confirmar:"
      confirmLabel={asked?.confirmLabel ?? "Confirmar"}
      pendingLabel="Salvando…"
      cancelLabel="Deixar como está"
      isPending={save.isPending}
      onConfirm={() => {
        if (asked === null) {
          return;
        }
        save.mutate(
          { value: asked.value, previous: asked.previous },
          { onSuccess: () => setAsked(null) },
        );
      }}
    >
      <ul className="grid list-disc gap-1 ps-5 text-sm">
        {(asked?.lines ?? []).map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </ConfirmDialog>
  );
  return { ask: setAsked, save, dialog };
}

/** "Ligar “X”?" or "Desligar “X”?". */
export function switchQuestion(title: string, next: boolean): string {
  return `${next ? "Ligar" : "Desligar"} “${title}”?`;
}

/** "Ligar a regra" or "Desligar a regra". */
export function switchConfirmLabel(next: boolean): string {
  return next ? "Ligar a regra" : "Desligar a regra";
}
