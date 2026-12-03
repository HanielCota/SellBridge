import {
  blocksPublishing,
  type RequiredAttribute,
} from "@sellbridge/shared/supplier-panel-catalog-completeness";
import { attributeFieldLabel } from "@sellbridge/shared/supplier-product-attributes";
import { TextField } from "@/components/form/form-field";
import { EmojiFreeTextareaField } from "@/components/form/emoji-free-textarea-field";
import {
  COMMON_ATTRIBUTES,
  descriptionLengthHint,
  inputIdOf,
  isPackageAttribute,
  type PanelFormValues,
  suggestedPriceFor,
  withSuggestedPriceFollowingCost,
} from "@/features/supplier-panel/catalog/draft-form";
import { NO_GTIN } from "@sellbridge/shared/product-fiscal";
import { MAX_MODEL_TITLE_LENGTH } from "@sellbridge/shared/product-grid";
import { PACKAGE_WEIGHT_ATTRIBUTE } from "@sellbridge/shared/shipping-weight";
import type { SupplierTaxSetup } from "@sellbridge/shared/supplier-fiscal";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { FieldReason, type ReasonsByField } from "./field-reason";
import { FiscalFields, NetWeightField } from "./fiscal-fields";
import { MercadoLivreCategoryLine, MercadoLivreFichaFields } from "./mercado-livre-ficha-fields";
import { SaleTermsFields } from "./sale-terms-fields";
import type { MercadoLivreFicha } from "@/features/supplier-panel/catalog/use-mercado-livre-ficha";

/** The supplier's product form asks Mercado Livre's sheet; a seller's own product does not. */
interface MercadoLivreSheet {
  readonly supplierId: string;
  readonly ficha: MercadoLivreFicha;
}

/** Codes are typed as they are: no capital first letter, autocorrect or spell check. */
const CODE_INPUT = {
  autoCapitalize: "off",
  autoCorrect: "off",
  autoComplete: "off",
  spellCheck: false,
} as const;

/** A product without its own brand goes as the marketplace's generic brand (`isNoBrand`). */
const NO_BRAND_HINT =
  "Produto sem marca? Deixe em branco ou escreva Sem marca: no Mercado Livre ele sai com a marca genérica.";

/** The packed weight is what Mercado Livre charges shipping by, so the reseller's profit too. */
const PACKAGE_WEIGHT_HINT =
  "O peso do produto somado ao da caixa: pese o pacote pronto para enviar. Em gramas.";

/** Barcodes and package measures are typed as digits; the rest of the sheet is free text. */
const ATTRIBUTE_INPUTS: Readonly<Record<string, { inputMode: "numeric" }>> = {
  GTIN: { inputMode: "numeric" },
  SELLER_PACKAGE_WEIGHT: { inputMode: "numeric" },
  SELLER_PACKAGE_HEIGHT: { inputMode: "numeric" },
  SELLER_PACKAGE_WIDTH: { inputMode: "numeric" },
  SELLER_PACKAGE_LENGTH: { inputMode: "numeric" },
};

export interface StepProps {
  values: PanelFormValues;
  errors: Readonly<Record<string, string>>;
  reasons: ReasonsByField;
  onChange: (change: Partial<PanelFormValues>) => void;
}

/**
 * "product": one product, with its code, prices and stock. "model": what every combination of a
 * colour and size grid shares; code, prices, stock and barcode are asked per combination.
 */
export type DetailsVariant = "product" | "model";

/** Asked once per combination in a grid, so the model's sheet leaves them out. */
const COMBINATION_ATTRIBUTES: ReadonlySet<string> = new Set(["GTIN"]);
const MODEL_FIELDS: ReadonlySet<string> = new Set(["title"]);
const MODEL_TITLE_HINT =
  "Sem a cor e o tamanho: eles entram sozinhos no nome de cada combinação. Exemplo: Tênis Casual Couro";

const MAIN_FIELDS = [
  {
    field: "sku",
    key: "sku",
    label: "Código",
    inputMode: "text",
    code: true,
    placeholder: "Ex.: VEST-AZUL-M",
  },
  {
    field: "title",
    key: "title",
    label: "Título",
    inputMode: "text",
    code: false,
    placeholder: "Ex.: Vestido midi viscose estampado - Azul",
  },
  {
    field: "costCents",
    key: "cost",
    label: "Custo (R$)",
    inputMode: "decimal",
    code: false,
    placeholder: "Ex.: 49,90",
  },
  {
    field: "suggestedPriceCents",
    key: "suggestedPrice",
    label: "Preço sugerido (R$)",
    inputMode: "decimal",
    code: false,
    placeholder: "Ex.: 79,90",
  },
  {
    field: "stock",
    key: "stock",
    label: "Estoque (un.)",
    inputMode: "numeric",
    code: false,
    placeholder: "Ex.: 25",
  },
] as const;

/** Where the suggested price came from, while it is still the one the cost gives. */
function suggestedPriceNote(values: PanelFormValues): string | undefined {
  const automatic = suggestedPriceFor(values.cost);
  if (values.suggestedPrice.trim() !== "" && values.suggestedPrice !== automatic) {
    return undefined;
  }
  return automatic === ""
    ? "Preencha o custo e o preço sugerido vem calculado: custo + 50%."
    : "Calculado pelo custo + 50%. Você pode mudar.";
}

/** The line under a field of this step: how the price is worked out, or the model title rule. */
function fieldNote(
  entry: { key: string; field: string },
  values: PanelFormValues,
  variant: string,
): string | undefined {
  if (entry.key === "suggestedPrice") return suggestedPriceNote(values);
  if (variant === "model" && entry.field === "title") return MODEL_TITLE_HINT;
  return undefined;
}

function errorsOf(errors: Readonly<Record<string, string>>, field: string): string[] {
  const message = errors[field];
  return message === undefined ? [] : [message];
}

/** The category's required attributes first, then the common ones and any the product has. */
function attributeList(values: PanelFormValues, required: readonly RequiredAttribute[]) {
  const known = [...required, ...COMMON_ATTRIBUTES];
  const extra = Object.keys(values.attributes)
    .filter((id) => !known.some((attribute) => attribute.id === id))
    .map((id) => ({ id, label: attributeFieldLabel(id) }));
  const seen = new Set<string>();
  return [...known, ...extra].filter((attribute) => {
    if (seen.has(attribute.id)) {
      return false;
    }
    seen.add(attribute.id);
    return true;
  });
}

/** For the NF-e, a product without a barcode carries "SEM GTIN" in its GTIN field. */
function NoGtinCheckbox({ values, onChange }: Pick<StepProps, "values" | "onChange">) {
  const checked = values.attributes.GTIN === NO_GTIN;
  return (
    <div className="flex min-h-11 items-center gap-3">
      <Checkbox
        id="panel-product-no-gtin"
        checked={checked}
        onCheckedChange={(next) =>
          onChange({ attributes: { ...values.attributes, GTIN: next === true ? NO_GTIN : "" } })
        }
      />
      <Label htmlFor="panel-product-no-gtin" className="font-normal">
        Não tem código de barras (SEM GTIN)
      </Label>
    </div>
  );
}

/**
 * The attributes asked as text fields: the common ones always, plus required and stored ones the
 * Mercado Livre sheet does not ask with its own field (a list, yes/no or a measure).
 */
function textAttributes(
  values: PanelFormValues,
  required: readonly RequiredAttribute[],
  options: { sheet: MercadoLivreSheet | undefined; variant: DetailsVariant },
) {
  const sheetIds = new Set((options.sheet?.ficha.fields ?? []).map((field) => field.id));
  const commonIds = new Set(COMMON_ATTRIBUTES.map((attribute) => attribute.id));
  return attributeList(values, required)
    .filter((attribute) => commonIds.has(attribute.id) || !sheetIds.has(attribute.id))
    .filter(
      (attribute) => options.variant === "product" || !COMBINATION_ATTRIBUTES.has(attribute.id),
    );
}

function TextAttributeField({
  attribute,
  required,
  values,
  errors,
  reasons,
  onChange,
  showFiscal,
}: StepProps & {
  attribute: { id: string; label: string };
  required: boolean;
  showFiscal: boolean;
}) {
  const field = `attributes.${attribute.id}`;
  return (
    // Content at the top: a note or checkbox under one field must not push its neighbor's input down.
    <div className="grid content-start gap-2">
      <TextField
        id={inputIdOf(field)}
        label={required ? `${attribute.label} (obrigatório)` : attribute.label}
        value={values.attributes[attribute.id] ?? ""}
        errors={errorsOf(errors, field)}
        onValueChange={(next) =>
          onChange({ attributes: { ...values.attributes, [attribute.id]: next } })
        }
        {...(ATTRIBUTE_INPUTS[attribute.id] === undefined
          ? {}
          : { ...CODE_INPUT, ...ATTRIBUTE_INPUTS[attribute.id] })}
      />
      <FieldReason field={field} reasons={reasons} />
      {attribute.id === PACKAGE_WEIGHT_ATTRIBUTE ? (
        <p className="text-footnote leading-normal text-muted-foreground">{PACKAGE_WEIGHT_HINT}</p>
      ) : null}
      {attribute.id === "BRAND" ? (
        <p className="text-footnote leading-normal text-muted-foreground">{NO_BRAND_HINT}</p>
      ) : null}
      {showFiscal && attribute.id === "GTIN" ? (
        <NoGtinCheckbox values={values} onChange={onChange} />
      ) : null}
    </div>
  );
}

function AttributeFields({
  values,
  errors,
  reasons,
  onChange,
  required,
  showFiscal,
  sheet,
  variant,
  withPackage,
}: StepProps & {
  required: readonly RequiredAttribute[];
  showFiscal: boolean;
  sheet: MercadoLivreSheet | undefined;
  variant: DetailsVariant;
  /** False when the package measures are asked in their own step. */
  withPackage: boolean;
}) {
  const requiredIds = new Set(required.filter(blocksPublishing).map((attribute) => attribute.id));
  const asText = textAttributes(values, required, { sheet, variant }).filter(
    (attribute) => withPackage || !isPackageAttribute(attribute.id),
  );
  const asked = new Set([...asText, ...COMMON_ATTRIBUTES].map((attribute) => attribute.id));
  return (
    <fieldset className="grid gap-4 sm:grid-cols-2">
      <legend className="section-title mb-3">Ficha técnica</legend>
      {sheet === undefined ? null : (
        <MercadoLivreCategoryLine
          supplierId={sheet.supplierId}
          ficha={sheet.ficha}
          values={values}
          onChange={onChange}
        />
      )}
      {asText.map((attribute) => (
        <TextAttributeField
          key={attribute.id}
          attribute={attribute}
          required={requiredIds.has(attribute.id)}
          values={values}
          errors={errors}
          reasons={reasons}
          onChange={onChange}
          showFiscal={showFiscal}
        />
      ))}
      {sheet === undefined ? null : (
        <MercadoLivreFichaFields
          supplierId={sheet.supplierId}
          ficha={sheet.ficha}
          values={values}
          errors={errors}
          reasons={reasons}
          onChange={onChange}
          askedElsewhere={asked}
        />
      )}
    </fieldset>
  );
}

/**
 * "Embalagem e peso": the package measures and, beside its weight, the product's own weight, so
 * the two weights are read together.
 */
function PackageFields(
  props: StepProps & { required: readonly RequiredAttribute[]; showFiscal: boolean },
) {
  const requiredIds = new Set(
    props.required.filter(blocksPublishing).map((attribute) => attribute.id),
  );
  const measures = attributeList(props.values, props.required).filter((attribute) =>
    isPackageAttribute(attribute.id),
  );
  const [weight, ...sizes] = measures;
  const field = (attribute: { id: string; label: string }) => (
    <TextAttributeField
      key={attribute.id}
      attribute={attribute}
      required={requiredIds.has(attribute.id)}
      values={props.values}
      errors={props.errors}
      reasons={props.reasons}
      onChange={props.onChange}
      showFiscal={props.showFiscal}
    />
  );
  return (
    <fieldset className="grid items-start gap-4 sm:grid-cols-2">
      <legend className="section-title mb-3">Embalagem e peso</legend>
      {weight === undefined ? null : field(weight)}
      {props.showFiscal ? (
        <NetWeightField values={props.values} errors={props.errors} onChange={props.onChange} />
      ) : null}
      {sizes.map(field)}
    </fieldset>
  );
}

function titleLimit(field: string, variant: DetailsVariant): number | undefined {
  if (field !== "title") {
    return undefined;
  }
  return variant === "model" ? MAX_MODEL_TITLE_LENGTH : 300;
}

const STOCK_FROM_BLING_NOTE_ID = "panel-product-stock-from-bling";

/** The stock comes from Bling: it is shown, not typed, so an edit here is never undone later. */
function StockFromBlingNote() {
  return (
    <p id={STOCK_FROM_BLING_NOTE_ID} className="text-footnote text-muted-foreground">
      Vem do seu Bling e se atualiza sozinho. Para mudar, mude no Bling.
    </p>
  );
}

function MainFields({
  values,
  errors,
  reasons,
  onChange,
  variant,
  stockFromBling,
}: StepProps & { variant: DetailsVariant; stockFromBling: boolean }) {
  const fields =
    variant === "product"
      ? MAIN_FIELDS
      : MAIN_FIELDS.filter((entry) => MODEL_FIELDS.has(entry.field));
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {fields.map((entry) => (
        <div
          key={entry.field}
          // Content at the top: the note under the price must not push the cost beside it down.
          className={cn("grid content-start gap-2", entry.field === "title" && "sm:col-span-2")}
        >
          <TextField
            id={inputIdOf(entry.field)}
            label={entry.label}
            value={values[entry.key]}
            errors={errorsOf(errors, entry.field)}
            onValueChange={(next) =>
              onChange(withSuggestedPriceFollowingCost(values, { [entry.key]: next }))
            }
            inputMode={entry.inputMode}
            placeholder={entry.placeholder}
            maxLength={titleLimit(entry.field, variant)}
            note={fieldNote(entry, values, variant)}
            {...(entry.code ? CODE_INPUT : {})}
            {...(entry.key === "stock" && stockFromBling
              ? {
                  readOnly: true,
                  "aria-describedby": STOCK_FROM_BLING_NOTE_ID,
                  className: "cursor-default bg-muted text-muted-foreground",
                }
              : {})}
          />
          {entry.key === "stock" && stockFromBling ? <StockFromBlingNote /> : null}
          <FieldReason field={entry.field} reasons={reasons} />
        </div>
      ))}
      <DescriptionField values={values} errors={errors} reasons={reasons} onChange={onChange} />
    </div>
  );
}

function DescriptionField({ values, errors, reasons, onChange }: StepProps) {
  return (
    <div className="grid gap-2 sm:col-span-2">
      <EmojiFreeTextareaField
        id={inputIdOf("description")}
        label="Descrição"
        value={values.description}
        maxLength={20_000}
        rows={6}
        errors={errorsOf(errors, "description")}
        onValueChange={(description) => onChange({ description })}
      />
      <p className="text-footnote text-muted-foreground tabular-nums">
        {descriptionLengthHint(values.description.trim().length)}
      </p>
      <FieldReason field="description" reasons={reasons} />
    </div>
  );
}

export function StepDetails(
  props: StepProps & {
    required: readonly RequiredAttribute[];
    /** Set for a supplier's product (NF-e data); left out for a seller's own one. */
    taxDefaults?: SupplierTaxSetup | null | undefined;
    mercadoLivre?: MercadoLivreSheet | undefined;
    variant?: DetailsVariant | undefined;
    /** The stock follows the supplier's Bling right now: shown read-only. */
    stockFromBling?: boolean | undefined;
    /** Which half of the form: the product, or its shipping and invoice; both when left out. */
    part?: "product" | "shipping" | undefined;
  },
) {
  const { values, errors, reasons, onChange, taxDefaults } = props;
  const variant = props.variant ?? "product";
  const part = props.part ?? "all";
  const showFiscal = taxDefaults !== undefined;
  return (
    <div className="grid gap-8">
      {part === "shipping" ? null : (
        <>
          <MainFields
            values={values}
            errors={errors}
            reasons={reasons}
            onChange={onChange}
            variant={variant}
            stockFromBling={props.stockFromBling === true}
          />
          <AttributeFields
            {...props}
            showFiscal={showFiscal}
            sheet={props.mercadoLivre}
            variant={variant}
            withPackage={part === "all"}
          />
        </>
      )}
      {part === "shipping" ? <PackageFields {...props} showFiscal={showFiscal} /> : null}
      {part === "product" || props.mercadoLivre === undefined ? null : (
        <SaleTermsFields values={values} errors={errors} onChange={onChange} />
      )}
      {part === "product" || taxDefaults === undefined ? null : (
        <FiscalFields
          values={values}
          errors={errors}
          reasons={reasons}
          onChange={onChange}
          taxDefaults={taxDefaults}
          netWeightElsewhere={part === "shipping"}
        />
      )}
    </div>
  );
}
