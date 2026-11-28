import { errorMessage } from "@/lib/errors";

export const CHOOSE_SUPPLIER_MESSAGE = "Escolha um fornecedor na lista para continuar.";
export const SAVED_BUT_STUCK_MESSAGE =
  "Seu fornecedor foi salvo, mas a próxima etapa não abriu. Toque em “Tentar de novo”.";

export type SupplierSaveOutcome =
  | { kind: "continued" }
  | { kind: "not_saved"; message: string }
  | { kind: "saved_not_continued"; message: string };

/**
 * Saves the choice, then opens the next step. Each failure says which part failed, so the screen
 * can keep the button usable instead of showing a saved state that never moves on.
 */
export async function saveThenContinue(
  save: () => Promise<unknown>,
  continueToNextStep: () => Promise<void>,
): Promise<SupplierSaveOutcome> {
  try {
    await save();
  } catch (caught) {
    return { kind: "not_saved", message: errorMessage(caught) };
  }
  try {
    await continueToNextStep();
  } catch {
    return { kind: "saved_not_continued", message: SAVED_BUT_STUCK_MESSAGE };
  }
  return { kind: "continued" };
}

/** With a single supplier on an unfiltered list and nothing chosen yet, that supplier is the pick. */
export function onlySupplierToPreselect<Supplier extends { id: string }>(
  suppliers: readonly Supplier[],
  chosenId: string | null,
  isFiltered: boolean,
): Supplier | null {
  if (chosenId !== null || isFiltered || suppliers.length !== 1) {
    return null;
  }
  return suppliers[0] ?? null;
}
