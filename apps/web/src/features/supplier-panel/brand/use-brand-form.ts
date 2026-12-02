import type { SupplierBrand } from "@sellbridge/database/repositories";
import { adminSupplierValuesSchema } from "@sellbridge/shared/schemas";
import { useCallback, useRef, useState, type FormEvent } from "react";
import { catalogFormErrors, supplierFormInput } from "@/features/admin-suppliers/form-values";
import { useCatalogAction } from "@/features/admin-suppliers/use-catalog-action";
import {
  brandFormValues,
  hasBrandChanges,
  visibleBrandErrors,
  type BrandErrors,
  type BrandValues,
} from "@/features/supplier-panel/brand/brand-form-values";
import {
  createOwnBrandFn,
  updateOwnBrandFn,
} from "@/features/supplier-panel/brand/brand.functions";
import { useUnsavedChanges } from "@/hooks/use-unsaved-changes";
import { errorMessage } from "@/lib/errors";

interface BrandFormOptions {
  brand: SupplierBrand | null;
  account: { email: string; name: string };
  onSaved: (brand: SupplierBrand) => void;
}

/**
 * The fields the supplier changed and then left: leaving any field (focus moving out of it)
 * reveals the errors of every field changed so far.
 */
function useFieldsLeft() {
  // A ref, not state: leaving a field reads it, and nothing on screen depends on it directly.
  const changedFields = useRef<ReadonlySet<string>>(new Set());
  const [leftFields, setLeftFields] = useState<ReadonlySet<string>>(new Set());
  const watchForm = useCallback((form: HTMLFormElement | null) => {
    if (form === null) return undefined;
    const reveal = () => setLeftFields(changedFields.current);
    form.addEventListener("focusout", reveal);
    return () => form.removeEventListener("focusout", reveal);
  }, []);
  return {
    leftFields,
    watchForm,
    markChanged: (fields: readonly string[]) => {
      changedFields.current = new Set([...changedFields.current, ...fields]);
    },
    reset: () => {
      changedFields.current = new Set();
      setLeftFields(new Set());
    },
  };
}

function validationErrors(values: BrandValues): BrandErrors {
  const parsed = adminSupplierValuesSchema.safeParse(supplierFormInput(values, undefined));
  return parsed.success ? {} : catalogFormErrors(parsed.error);
}

/**
 * State of the brand form: values against the last saved ones (for the save bar and the leave
 * warning), validation with the team's supplier schema, and the create or update call. A field's
 * error shows once the supplier leaves it and clears as soon as it is fixed.
 */
export function useBrandForm({ brand, account, onSaved }: BrandFormOptions) {
  const isNew = brand === null;
  const [saved, setSaved] = useState(() => brandFormValues(brand, account));
  const [values, setValues] = useState(saved);
  const leaving = useFieldsLeft();
  const [triedToSave, setTriedToSave] = useState(false);
  const errors = visibleBrandErrors(validationErrors(values), leaving.leftFields, triedToSave);
  // Remounts the fields on discard so local state (the "Outra" niche text) resets too.
  const [resetCount, setResetCount] = useState(0);
  const isDirty = hasBrandChanges(values, saved);
  useUnsavedChanges(isDirty);
  const save = useCatalogAction(
    isNew ? createOwnBrandFn : updateOwnBrandFn,
    isNew ? "Marca cadastrada" : "Dados da marca salvos",
    onSaved,
  );

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setTriedToSave(true);
    const parsed = adminSupplierValuesSchema.safeParse(supplierFormInput(values, undefined));
    if (!parsed.success) {
      return;
    }
    const submitted = values;
    save.mutate(
      { data: parsed.data },
      {
        onSuccess: () => {
          setSaved(submitted);
          setTriedToSave(false);
        },
      },
    );
  }

  return {
    values,
    errors,
    resetCount,
    isDirty,
    isPending: save.isPending,
    failure: save.isError ? errorMessage(save.error) : null,
    change: (next: Partial<BrandValues>) => {
      setValues((current) => ({ ...current, ...next }));
      leaving.markChanged(Object.keys(next));
    },
    watchForm: leaving.watchForm,
    discard: () => {
      setValues(saved);
      leaving.reset();
      setTriedToSave(false);
      setResetCount((count) => count + 1);
    },
    submit,
  };
}

export type BrandFormState = ReturnType<typeof useBrandForm>;
