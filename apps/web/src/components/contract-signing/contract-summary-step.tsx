import { SquareArrowRightUpIcon } from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";
import type { ContractDocument } from "@sellbridge/shared/contract-documents";
import { Link } from "@tanstack/react-router";
import { AuthSubmitButton } from "@/components/auth/auth-page";
import { submitHandler } from "@/components/form/form-bindings";
import { Checkbox } from "@/components/ui/checkbox";
import { summaryItemElementId } from "@/features/contract-signing/use-contract-signing";
import { areAllSummaryItemsConfirmed } from "@/features/contract-signing/summary-selection";
import { cn } from "@/lib/utils";

interface ContractSummaryStepProps {
  contract: ContractDocument;
  confirmed: ReadonlySet<string>;
  /** Lines to highlight after a send with something unticked. */
  highlighted: ReadonlySet<string>;
  error: string | null;
  isPending: boolean;
  onToggle: (itemId: string, checked: boolean) => void;
  onToggleAll: (checked: boolean) => void;
  onSubmit: () => Promise<void>;
}

const SUMMARY_ERROR_ID = "contract-summary-error";
const CHECK_ALL_ID = "contract-item-all";

/** Step 1: one box per summary line, the full contract a tap away, then the code by e-mail. */
export function ContractSummaryStep(props: ContractSummaryStepProps) {
  const { contract } = props;
  return (
    <form noValidate className="grid gap-4" onSubmit={submitHandler(props.onSubmit)}>
      <fieldset
        className="grid gap-2"
        aria-describedby={props.error === null ? undefined : SUMMARY_ERROR_ID}
      >
        <legend className="mb-2 text-subhead font-medium">
          Marque cada ponto para confirmar que leu:
        </legend>
        {contract.summary.map((item) => (
          <SummaryLine
            key={item.id}
            id={summaryItemElementId(item.id)}
            text={item.text}
            checked={props.confirmed.has(item.id)}
            invalid={props.highlighted.has(item.id)}
            onCheckedChange={(checked) => props.onToggle(item.id, checked)}
          />
        ))}
      </fieldset>
      <label
        htmlFor={CHECK_ALL_ID}
        className="flex min-h-11 cursor-pointer items-center gap-3 rounded-2xl bg-muted px-4 py-3"
      >
        <Checkbox
          id={CHECK_ALL_ID}
          checked={areAllSummaryItemsConfirmed(
            contract.summary.map((item) => item.id),
            props.confirmed,
          )}
          onCheckedChange={(state) => props.onToggleAll(state === true)}
        />
        <span className="text-subhead font-medium">Li e concordo com todos os pontos acima</span>
      </label>
      <Link
        to={contract.path}
        target="_blank"
        className="inline-flex min-h-11 items-center gap-2 text-subhead font-medium text-brand-text underline underline-offset-2"
      >
        <Icon icon={SquareArrowRightUpIcon} aria-hidden="true" className="size-4" />
        Ler o contrato completo
      </Link>
      <AuthSubmitButton
        isPending={props.isPending}
        idleLabel="Enviar código para o meu e-mail"
        pendingLabel="Enviando código…"
      />
      {props.error === null ? null : (
        <p id={SUMMARY_ERROR_ID} role="alert" className="px-1 text-footnote text-destructive">
          {props.error}
        </p>
      )}
    </form>
  );
}

function SummaryLine(props: {
  id: string;
  text: string;
  checked: boolean;
  invalid: boolean;
  onCheckedChange: (checked: boolean) => void;
}) {
  return (
    // The whole card is the label, so a tap anywhere on it ticks the box.
    <label
      htmlFor={props.id}
      className={cn(
        "flex min-h-11 cursor-pointer items-start gap-3 rounded-2xl border border-border px-4 py-3",
        props.invalid && "ring-2 ring-destructive/40",
      )}
    >
      <Checkbox
        id={props.id}
        checked={props.checked}
        aria-invalid={props.invalid}
        onCheckedChange={(state) => props.onCheckedChange(state === true)}
        className="mt-0.5"
      />
      <span className="text-subhead leading-relaxed">{props.text}</span>
    </label>
  );
}
