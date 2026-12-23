import { type SetStateAction, useEffect, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { forwardOrderSchemaFor, type DeliveryAddress } from "@sellbridge/shared/schemas";
import { RESELLER_LABEL_REQUIRED } from "@sellbridge/shared/reseller-label-file";
import { toast } from "sonner";
import type { CepAddress } from "@/features/cities/cep-lookup";
import { addressImportNeeded } from "@/features/fulfillment/address-import-needed";
import { contactWarning } from "@/features/fulfillment/contact-warning";
import {
  clearForwardErrors,
  type ForwardErrors,
  type ForwardField,
  firstForwardErrorField,
  forwardErrorsByField,
} from "@/features/fulfillment/forward-errors";
import { linksProductsOnOrder } from "@/features/fulfillment/forward-blockers";
import {
  addressProblems,
  type ForwardStepId,
  forwardSteps,
  initialForwardStep,
  nextForwardStep,
  previousForwardStep,
  shownForwardSteps,
} from "@/features/fulfillment/forward-steps";
import { forwardOrderFn } from "@/features/fulfillment/fulfillment.functions";
import { hasSupplierItem } from "@/features/fulfillment/shopee-label-maker";
import { getMarketplaceShippingFn } from "@/features/fulfillment/marketplace.functions";
import { errorMessage } from "@/lib/errors";
import { fileToBase64 } from "@/features/supplier-panel/import/import-file";
import type { PickedLabel } from "@/features/fulfillment/picked-label";
import {
  type ForwardLabelSource,
  forwardLabelSource,
} from "@/features/fulfillment/typed-sale-label";
import { FORWARD_FIELD_ID_PREFIX } from "./address-step";
import { FORWARD_LABEL_BUTTON_ID } from "./typed-sale-label-step";

type Detail = Awaited<
  ReturnType<typeof import("@/features/fulfillment/fulfillment.functions").getFulfillmentFn>
>;
type Forwarded = Awaited<ReturnType<typeof forwardOrderFn>>;

const ADDRESS_FIELDS: readonly ForwardField[] = [
  "postalCode",
  "street",
  "number",
  "complement",
  "neighborhood",
  "city",
  "state",
];
const MISSING_ADDRESS_NOTE =
  "O Mercado Livre não mandou o endereço completo. Busque a etiqueta ou digite o endereço na etapa Endereço.";
const LOOKUP_FAILED_NOTE =
  "Não conseguimos buscar o endereço no Mercado Livre agora. Busque a etiqueta ou digite o endereço na etapa Endereço.";

/** The forward window's state: the address being checked, the step on screen, and sending. */
export function useForwardSteps(detail: Detail, onForwarded: (links: Forwarded) => Promise<void>) {
  const { steps, supplierMakesLabel } = useStepList(detail);
  const [address, setAddress] = useState<DeliveryAddress>(
    () => detail.order.marketplaceAddress ?? emptyAddress(detail.order.buyerName),
  );
  const [step, setStep] = useState<ForwardStepId>(() =>
    initialForwardStep(steps, address, detail.order.marketplace),
  );
  const editing = useAddressEditing(setAddress);
  const sentLabel = useSentLabel(forwardLabelSource(detail), () => setStep("label"));
  const lookupNote = useAutomaticAddressLookup(detail, editing.importAddress);
  const send = useSend({
    orderId: detail.order.id,
    marketplace: detail.order.marketplace,
    address,
    editing,
    onForwarded,
    onProblem: showStepOf,
    sentLabel,
  });
  /** A problem found on sending takes the reseller back to the step where it is. */
  function showStepOf(field: ForwardField) {
    if (field === "notes") {
      focusField(field);
      return;
    }
    setStep(field === "recipient" ? "recipient" : "address");
    focusField(field);
  }
  const showProblems = problemsShower(address, detail.order.marketplace, editing.setErrors);
  function goTo(target: ForwardStepId | null) {
    if (target !== null) {
      setStep(target);
    }
  }
  /** Points out what the step on screen still needs; whether there was anything. */
  const stepProblems: Partial<Record<ForwardStepId, () => boolean>> = {
    label: sentLabel.isMissing,
    recipient: () => showProblems(["recipient"]),
    address: () => showProblems(ADDRESS_FIELDS),
  };
  function next() {
    if (stepProblems[step]?.() !== true) {
      goTo(nextForwardStep(steps, step));
    }
  }
  const back = previousForwardStep(steps, step);
  return {
    steps,
    step,
    supplierMakesLabel,
    sentLabel,
    address,
    lookupNote,
    ...editing,
    ...send,
    next,
    back: back === null ? null : () => setStep(back),
    edit: setStep,
  };
}

function useStepList(detail: Detail) {
  // Fixed on opening: tying the products must not reorder the steps under the reseller.
  const [openingSteps] = useState(() =>
    forwardSteps(detail.order.marketplace, hasProductsToLink(detail)),
  );
  const supplierMakesLabel = supplierMakesShopeeLabel(detail);
  return { steps: shownForwardSteps(openingSteps, supplierMakesLabel), supplierMakesLabel };
}

/** On a sale typed by hand Shopee gives the supplier no label: the reseller sends the file. */
function supplierMakesShopeeLabel(detail: Detail): boolean {
  const { marketplace, manualSale } = detail.order;
  return marketplace === "shopee" && !manualSale && hasSupplierItem(detail.items);
}

export type SentLabelState = ReturnType<typeof useSentLabel>;

/** The label file that goes along with a sale typed by hand, and the problem of not having it. */
function useSentLabel(source: ForwardLabelSource, showStep: () => void) {
  const [label, setLabel] = useState<PickedLabel | null>(null);
  const [error, setError] = useState<string | null>(null);
  function change(next: PickedLabel | null, problem: string | null) {
    setLabel(next);
    setError(problem);
  }
  /** Says so under the file button, and takes the reseller there. */
  function isMissing(): boolean {
    if (source !== "required" || label !== null) {
      return false;
    }
    setError((previous) => previous ?? RESELLER_LABEL_REQUIRED);
    showStep();
    requestAnimationFrame(() => document.getElementById(FORWARD_LABEL_BUTTON_ID)?.focus());
    return true;
  }
  return { source, label, error, change, isMissing };
}

function hasProductsToLink(detail: Detail): boolean {
  return (
    linksProductsOnOrder(detail.order.marketplace) &&
    detail.items.some((item) => item.supplierId === null)
  );
}

/** Shows the address problems of `fields` under them; whether there was any. */
function problemsShower(
  address: DeliveryAddress,
  marketplace: string | null,
  setErrors: (update: (previous: ForwardErrors) => ForwardErrors) => void,
) {
  return (fields: readonly ForwardField[]): boolean => {
    const problems = addressProblems(address, marketplace);
    const found: ForwardErrors = {};
    for (const field of fields) {
      const problem = problems[field];
      if (problem !== undefined) {
        found[field] = problem;
      }
    }
    setErrors((previous) => ({ ...previous, ...found }));
    const first = firstForwardErrorField(found);
    if (first === null) {
      return false;
    }
    focusField(first);
    return true;
  };
}

/** The notes and the click that creates the supplier orders, checked by the server's own schema. */
function useSend({
  orderId,
  marketplace,
  address,
  editing,
  onForwarded,
  onProblem,
  sentLabel,
}: {
  orderId: string;
  marketplace: string | null;
  address: DeliveryAddress;
  editing: ReturnType<typeof useAddressEditing>;
  onForwarded: (links: Forwarded) => Promise<void>;
  onProblem: (field: ForwardField) => void;
  sentLabel: SentLabelState;
}) {
  const [notesChecked, setNotesChecked] = useState(false);
  const forward = useMutation({
    mutationFn: async () => {
      const parsed = forwardOrderSchemaFor(marketplace).safeParse({
        orderId,
        address,
        notes: editing.notes,
      });
      if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? "Confira o endereço");
      if (sentLabel.label === null) {
        return forwardOrderFn({ data: parsed.data });
      }
      const labelBase64 = await fileToBase64(sentLabel.label.file);
      return forwardOrderFn({ data: { ...parsed.data, labelBase64 } });
    },
    onSuccess: onForwarded,
    onError: (error) => toast.error(errorMessage(error), { id: "action-error" }),
  });
  function submit() {
    setNotesChecked(true);
    if (sentLabel.isMissing() || contactWarning(editing.notes) !== null) {
      return;
    }
    const parsed = forwardOrderSchemaFor(marketplace).safeParse({
      orderId,
      address,
      notes: editing.notes,
    });
    const found = parsed.success ? {} : forwardErrorsByField(parsed.error.issues);
    editing.setErrors(found);
    const first = firstForwardErrorField(found);
    if (first !== null) {
      onProblem(first);
      return;
    }
    forward.mutate();
  }
  return { forward, submit, notesChecked, setNotesChecked };
}

/** Typing in a field, or a CEP that filled some, takes their old problem away. */
function useAddressEditing(setAddress: (next: SetStateAction<DeliveryAddress>) => void) {
  const [errors, setErrors] = useState<ForwardErrors>({});
  const [notes, setNotes] = useState("");
  function changeField(key: keyof DeliveryAddress, value: string) {
    setAddress((previous) => ({ ...previous, [key]: value }));
    setErrors((previous) => clearForwardErrors(previous, [key]));
  }
  function applyCepAddress(found: CepAddress) {
    const { street, neighborhood, city, state } = found;
    setAddress((previous) => ({ ...previous, street, neighborhood, city, state }));
    setErrors((previous) =>
      clearForwardErrors(previous, ["street", "neighborhood", "city", "state"]),
    );
  }
  /** An address brought in from the label or the marketplace takes the old problems away. */
  function importAddress(found: Partial<DeliveryAddress>) {
    setAddress((previous) => ({ ...previous, ...found }));
    setErrors((previous) => clearForwardErrors(previous, ["recipient", ...ADDRESS_FIELDS]));
  }
  function changeNotes(value: string) {
    setNotes(value);
    setErrors((previous) => clearForwardErrors(previous, ["notes"]));
  }
  return { errors, setErrors, notes, changeField, applyCepAddress, importAddress, changeNotes };
}

/**
 * An order from Mercado Livre that came without a complete address asks for it once, on
 * opening: the reseller should not have to find the button that does it.
 */
function useAutomaticAddressLookup(
  detail: Detail,
  importAddress: (address: Partial<DeliveryAddress>) => void,
): string | null {
  const [lookupNote, setLookupNote] = useState<string | null>(null);
  const lookUp = useMutation({
    mutationFn: () => getMarketplaceShippingFn({ data: { orderId: detail.order.id } }),
    onSuccess: (result) => {
      if (result.addressDraft !== null) {
        importAddress(result.addressDraft);
        setLookupNote(
          "Endereço do comprador trazido do Mercado Livre. Confira nas próximas etapas.",
        );
        return;
      }
      setLookupNote(MISSING_ADDRESS_NOTE);
    },
    // The marketplace's own reason ("Número de pedido inválido") means nothing to the reseller,
    // and what to do next is the same either way.
    onError: () => setLookupNote(LOOKUP_FAILED_NOTE),
  });
  const asked = useRef(false);
  const needed =
    detail.order.marketplace === "mercado_livre" &&
    !detail.order.manualSale &&
    addressImportNeeded(detail.order.marketplaceAddress);
  useEffect(() => {
    if (asked.current || !needed) {
      return;
    }
    asked.current = true;
    lookUp.mutate();
  }, [needed, lookUp]);
  return lookUp.isPending ? "Buscando o endereço no Mercado Livre…" : lookupNote;
}

/** After the step or the fields render: the field with the problem may not be on screen yet. */
function focusField(field: ForwardField) {
  requestAnimationFrame(() => {
    document.getElementById(`${FORWARD_FIELD_ID_PREFIX}${field}`)?.focus();
  });
}

function emptyAddress(buyerName: string | null): DeliveryAddress {
  return {
    recipient: buyerName ?? "",
    street: "",
    number: "",
    complement: "",
    neighborhood: "",
    city: "",
    state: "",
    postalCode: "",
  };
}
