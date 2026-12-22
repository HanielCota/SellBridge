import { PUBLISH_STEPS, type PublishStep } from "@/features/listings/publish-steps";
import { cn } from "@/lib/utils";

const STEP_NAMES: Record<PublishStep, string> = {
  fotos: "Fotos",
  texto: "Texto",
  preco: "Preço e loja",
};

/** "Fotos, Texto, Preço e loja": how far she is and how little is left. */
export function StepProgress({ current }: { readonly current: PublishStep }) {
  const currentIndex = PUBLISH_STEPS.indexOf(current);
  return (
    <ol aria-label="Passos da publicação" className="grid grid-cols-3 gap-2 text-sm">
      {PUBLISH_STEPS.map((step, index) => (
        <li
          key={step}
          aria-current={step === current ? "step" : undefined}
          className={cn(
            "border-t-4 pt-1.5 transition-colors duration-200",
            index <= currentIndex ? "border-foreground" : "border-border",
            step === current ? "font-semibold" : "text-muted-foreground",
          )}
        >
          {STEP_NAMES[step]}
        </li>
      ))}
    </ol>
  );
}
