import { type MouseEvent } from "react";
import { ACTION_ICONS } from "@/components/icons/action-icons";
import { Icon } from "@/components/icons/icon";
import { Button } from "@/components/ui/button";
import { pluralize } from "@/features/listings/listing-count";
import { type ListingFormApi } from "@/features/listings/use-listing-form";
import { type PublishSteps } from "@/features/listings/use-publish-steps";

const PublishIcon = ACTION_ICONS.publish.icon;

/**
 * "Continuar" and "Publicar" share one spot: the second click of a double click must not skip a
 * step, much less publish.
 */
function ignoreRepeatedClick(event: MouseEvent) {
  if (event.detail > 1) {
    event.preventDefault();
  }
}

function publishLabel(count: number): string {
  return count > 1 ? `Publicar em ${pluralize(count, "loja", "lojas")}` : "Publicar";
}

/** Sticky bar at the bottom: one step back, and the one action of the step on screen. */
export function PublishBar({
  form,
  steps,
  blockedReason,
  submitError,
  hasNextProduct,
}: {
  readonly form: ListingFormApi;
  readonly steps: PublishSteps;
  /** Why it cannot be published right now; only said on the last step. */
  readonly blockedReason: string | null;
  readonly submitError: string | null;
  /** In a queue with products left: the button says it moves on. */
  readonly hasNextProduct: boolean;
}) {
  const { previous } = steps;
  const isLastStep = steps.next === null;
  const message = isLastStep ? (blockedReason ?? submitError) : null;
  return (
    <section
      aria-label="Publicar"
      className="sticky bottom-0 z-20 -mx-4 border-t border-border bg-background px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] md:-mx-8 md:px-8"
    >
      <div className="mx-auto max-w-140 space-y-3">
        {message === null ? null : (
          <p role="alert" className="text-sm font-medium text-destructive">
            {message}
          </p>
        )}
        <div className="flex items-center gap-3">
          {previous === null ? null : (
            <Button variant="outline" size="lg" onClick={() => void steps.goTo(previous)}>
              Voltar
            </Button>
          )}
          {isLastStep ? (
            <PublishButton
              form={form}
              blocked={blockedReason !== null}
              hasNextProduct={hasNextProduct}
            />
          ) : (
            <Button type="submit" size="lg" className="ml-auto" onClick={ignoreRepeatedClick}>
              Continuar
            </Button>
          )}
        </div>
      </div>
    </section>
  );
}

function PublishButton({
  form,
  blocked,
  hasNextProduct,
}: {
  readonly form: ListingFormApi;
  readonly blocked: boolean;
  readonly hasNextProduct: boolean;
}) {
  return (
    <form.Subscribe
      selector={(state) => ({
        count: state.values.storeConnectionIds.length,
        isSubmitting: state.isSubmitting,
      })}
    >
      {({ count, isSubmitting }) => (
        <Button
          type="submit"
          size="lg"
          className="ml-auto"
          disabled={isSubmitting || blocked}
          onClick={ignoreRepeatedClick}
        >
          <Icon icon={PublishIcon} aria-hidden="true" />
          <SubmitLabel isSubmitting={isSubmitting} count={count} hasNextProduct={hasNextProduct} />
        </Button>
      )}
    </form.Subscribe>
  );
}

function SubmitLabel({
  isSubmitting,
  count,
  hasNextProduct,
}: {
  isSubmitting: boolean;
  count: number;
  hasNextProduct: boolean;
}) {
  if (isSubmitting) {
    return "Enviando…";
  }
  return hasNextProduct ? "Publicar e seguir" : publishLabel(count);
}
