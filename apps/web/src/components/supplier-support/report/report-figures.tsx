import type { SupplierSupportReport } from "@sellbridge/shared/supplier-support-report";
import { HintedText } from "@/components/ui/hint";
import { useCountingNumber } from "@/hooks/use-counting-number";
import {
  cameBackCopy,
  finishedCopy,
  firstResponseCopy,
  onTimeCopy,
  receivedCopy,
  type FigureCopy,
} from "@/features/supplier-support/support-report-copy";

interface Figure extends FigureCopy {
  label: string;
  /** The legend of a name the supplier may not read the same way we do. */
  hint?: string;
}

function figuresOf(report: SupplierSupportReport): Figure[] {
  return [
    { label: "Recebidas", ...receivedCopy(report) },
    { label: "Primeira resposta", ...firstResponseCopy(report) },
    {
      label: "Respondidas em até 1 dia útil",
      hint: "Regra de ouro 4: responda até o próximo dia útil. Sexta e sábado valem até segunda",
      ...onTimeCopy(report.answeredOnTime),
    },
    {
      label: "Finalizadas",
      hint: "Inclui as que encerram sozinhas quando a loja fica 7 dias sem responder",
      ...finishedCopy(report.finished),
    },
    {
      label: "Voltaram",
      hint: "Finalizadas em que a loja escreveu de novo em até 7 dias",
      ...cameBackCopy(report.cameBack),
    },
  ];
}

function FigureLabel({ figure }: { figure: Figure }) {
  if (figure.hint === undefined) {
    return <dt className="text-sm text-muted-foreground">{figure.label}</dt>;
  }
  return (
    <dt className="text-sm text-muted-foreground">
      <HintedText label={figure.hint} className="hinted-term">
        {figure.label}
      </HintedText>
    </dt>
  );
}

const WHOLE_FIGURE = /^(d+)(%?)$/u;

/** A whole number (or percent) counts to its new value when the period changes; "—" stays. */
function CountingFigure({ text }: { text: string }) {
  const match = WHOLE_FIGURE.exec(text);
  const target = match === null ? 0 : Number(match[1]);
  const shown = useCountingNumber(target);
  if (match === null) return text;
  return `${Math.round(shown)}${match[2] ?? ""}`;
}

/** The period's figures in one card, each with the sentence that says what it counts. */
export function ReportFigures({ report }: { report: SupplierSupportReport }) {
  return (
    <section
      aria-label={`Números dos últimos ${report.days} dias`}
      className="surface-card rounded-3xl bg-card p-5"
    >
      {/* On wide screens the five share rows, so a label on two lines keeps the numbers level. */}
      <dl className="motion-list grid gap-x-6 gap-y-5 [--enter-delay:120ms] sm:grid-cols-2 lg:grid-cols-5 lg:grid-rows-[auto_auto_auto]">
        {figuresOf(report).map((figure) => (
          <div
            key={figure.label}
            className="space-y-1 lg:row-span-3 lg:grid lg:grid-rows-subgrid lg:gap-y-1 lg:space-y-0"
          >
            <FigureLabel figure={figure} />
            <dd className="text-2xl font-semibold tracking-tight tabular-nums">
              <CountingFigure text={figure.figure} />
            </dd>
            <dd className="text-xs text-muted-foreground">{figure.detail}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
