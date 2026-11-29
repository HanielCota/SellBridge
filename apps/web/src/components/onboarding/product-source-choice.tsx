import { ArrowLeft02Icon, ArrowRight02Icon } from "@hugeicons/core-free-icons";
import { Icon } from "@/components/icons/icon";
import type { OnboardingProfile } from "@sellbridge/database/repositories";
import type { ProductSourceChoice } from "@sellbridge/shared/product-sources";
import { useState } from "react";
import { SupplierPicker } from "@/components/onboarding/supplier-picker";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { saveOnboardingProductSources } from "@/features/onboarding/onboarding.functions";
import { CHOOSE_SUPPLIER_MESSAGE, saveThenContinue } from "@/features/onboarding/supplier-step";
import { useUnsavedChanges } from "@/hooks/use-unsaved-changes";

/** The MVP sells only supplier products: the mode is always "suppliers" (the column stays). */
const SUPPLIERS_MODE = "suppliers" satisfies ProductSourceChoice["mode"];

function useSaveSources(onSaved: () => Promise<void>) {
  const [isSaving, setIsSaving] = useState(false);
  const [isSaved, setIsSaved] = useState(false);
  const [needsRetry, setNeedsRetry] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function save(choice: ProductSourceChoice) {
    setError(null);
    setIsSaving(true);
    const outcome = await saveThenContinue(
      () => saveOnboardingProductSources({ data: choice }),
      onSaved,
    );
    setIsSaving(false);
    if (outcome.kind === "continued") {
      setIsSaved(true);
      return;
    }
    setNeedsRetry(outcome.kind === "saved_not_continued");
    setError(outcome.message);
  }
  return { save, isSaving, isSaved, needsRetry, error, showError: setError };
}

function useProductSourceChoice(profile: OnboardingProfile, onSaved: () => Promise<void>) {
  const initialSupplierId = profile.starterSupplier?.id ?? null;
  const [supplierId, setSupplierId] = useState(initialSupplierId);
  const saving = useSaveSources(onSaved);
  // An old own-only or mixed account saving the same supplier still moves to "suppliers".
  const dirty = supplierId !== initialSupplierId || profile.productSourceMode !== SUPPLIERS_MODE;
  // Only replacing a saved supplier asks before leaving: a first pick loses nothing, and the
  // warning kept new resellers from looking around before choosing.
  const replacesSavedSupplier = initialSupplierId !== null && supplierId !== null;
  const canDiscard = useUnsavedChanges(dirty && replacesSavedSupplier && !saving.isSaved);
  // Never disabled for a missing choice: a click that does nothing left resellers stuck.
  const disabled = saving.isSaving || saving.isSaved;
  return { supplierId, setSupplierId, saving, canDiscard, disabled };
}

function saveButtonLabel(saving: ReturnType<typeof useSaveSources>): string {
  if (saving.isSaved) return "Fornecedor salvo";
  if (saving.isSaving) return "Salvando…";
  if (saving.needsRetry) return "Tentar de novo";
  return "Salvar fornecedor";
}

function SourceChoiceActions({
  saving,
  disabled,
  onBack,
  onSave,
}: {
  saving: ReturnType<typeof useSaveSources>;
  disabled: boolean;
  onBack: () => void;
  onSave: () => void;
}) {
  // Reaches 1px short of the card edges, so a scrolled card's ring cannot show beside the bar while
  // the card's own hairline edge stays visible; the divider keeps the content width.
  return (
    <div className="sticky top-[calc(var(--app-header-height,0px)+var(--radius-3xl))] z-10 -mx-[calc(1.25rem-1px)] flex flex-wrap items-center justify-between gap-2 bg-card px-[calc(1.25rem-1px)] py-2 after:absolute after:inset-x-[calc(1.25rem-1px)] after:bottom-0 after:h-px after:bg-border sm:-mx-[calc(2rem-1px)] sm:px-[calc(2rem-1px)] sm:after:inset-x-[calc(2rem-1px)]">
      <Button
        type="button"
        variant="ghost"
        size="lg"
        disabled={saving.isSaving}
        onClick={() => {
          onBack();
        }}
      >
        <Icon icon={ArrowLeft02Icon} aria-hidden="true" />
        Voltar
      </Button>
      <Button
        type="button"
        size="lg"
        disabled={disabled}
        onClick={() => {
          onSave();
        }}
      >
        {saveButtonLabel(saving)}
        <Icon icon={ArrowRight02Icon} aria-hidden="true" />
      </Button>
    </div>
  );
}

export function ProductSourceChoice({
  profile,
  onBack,
  onSaved,
}: {
  profile: OnboardingProfile;
  onBack: () => void;
  onSaved: () => Promise<void>;
}) {
  const { supplierId, setSupplierId, saving, canDiscard, disabled } = useProductSourceChoice(
    profile,
    onSaved,
  );
  return (
    <div className="grid min-w-0 grid-cols-1 gap-5">
      <div className="space-y-1">
        <h2 className="text-subhead font-semibold">
          De qual fornecedor você vai vender os produtos?
        </h2>
        <p className="text-sm text-muted-foreground">
          O fornecedor guarda o estoque e envia os produtos aos seus compradores. Este será o
          fornecedor da sua próxima loja, e dá para trocar depois.
        </p>
      </div>
      {saving.error === null ? null : (
        <Alert variant="destructive">
          <AlertDescription>{saving.error}</AlertDescription>
        </Alert>
      )}
      <SourceChoiceActions
        saving={saving}
        disabled={disabled}
        onBack={() => {
          if (canDiscard()) onBack();
        }}
        onSave={() => {
          if (supplierId === null) {
            saving.showError(CHOOSE_SUPPLIER_MESSAGE);
            return;
          }
          void saving.save({ mode: SUPPLIERS_MODE, supplierId });
        }}
      />
      <fieldset
        className="min-w-0"
        disabled={saving.isSaving || saving.isSaved}
        aria-label="Escolha do fornecedor"
      >
        <SupplierPicker
          value={supplierId}
          onChange={(supplier) => {
            setSupplierId(supplier.id);
            if (saving.error === CHOOSE_SUPPLIER_MESSAGE) saving.showError(null);
          }}
          onboarding
        />
      </fieldset>
    </div>
  );
}
