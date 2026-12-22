import {
  LISTING_DESCRIPTION_MAX_LENGTH,
  LISTING_TITLE_MAX_LENGTH,
  listingDescriptionSchema,
  listingTitleSchema,
} from "@sellbridge/shared/schemas";
import { EmojiFreeTextareaField } from "@/components/form/emoji-free-textarea-field";
import { TextareaField } from "@/components/form/textarea-field";
import { useListingAiSummary } from "@/components/listing-ai/listing-ai-query";
import {
  useAutomaticDescription,
  useAutomaticTitle,
} from "@/components/listing-ai/use-automatic-texts";
import { type ListingProduct } from "@/features/listings/listing-form-schema";
import { type ListingFormApi } from "@/features/listings/use-listing-form";
import { cn } from "@/lib/utils";

/** "47 de 60 letras", turning red when a supplier's text already arrives over the limit. */
function LetterCount({ value, max }: { value: string; max: number }) {
  const length = value.trim().length;
  return (
    <p className={cn("tabular-nums", length > max && "font-medium text-destructive")}>
      {length.toLocaleString("pt-BR")} de {max.toLocaleString("pt-BR")} letras
    </p>
  );
}

function TextNotes({ aiNote, value, max }: { aiNote: string | null; value: string; max: number }) {
  return (
    <div className="mt-2 space-y-0.5 text-sm text-muted-foreground">
      <p aria-live="polite" className="empty:hidden">
        {aiNote}
      </p>
      <LetterCount value={value} max={max} />
    </div>
  );
}

interface TextFieldProps {
  readonly product: ListingProduct;
  readonly value: string;
  readonly errors: readonly unknown[];
  readonly onBlur: () => void;
  readonly onChange: (value: string) => void;
}

function TitleField({ product, value, errors, onBlur, onChange }: TextFieldProps) {
  const aiNote = useAutomaticTitle(product.id, {
    current: value,
    supplier: product.title,
    onUse: onChange,
  });
  return (
    <div>
      <TextareaField
        id="title"
        label="Título"
        // Two lines, so a phone shows the whole title; it is still one line of text.
        rows={2}
        className="min-h-0"
        maxLength={LISTING_TITLE_MAX_LENGTH}
        value={value}
        errors={errors}
        onBlur={onBlur}
        onValueChange={(next) => onChange(next.replace(/\s*\n\s*/g, " "))}
      />
      <TextNotes aiNote={aiNote} value={value} max={LISTING_TITLE_MAX_LENGTH} />
    </div>
  );
}

function DescriptionField({ product, value, errors, onBlur, onChange }: TextFieldProps) {
  const aiNote = useAutomaticDescription(product.id, {
    current: value,
    supplier: product.description,
    onUse: onChange,
  });
  return (
    <div>
      <EmojiFreeTextareaField
        id="description"
        label="Descrição"
        rows={6}
        maxLength={LISTING_DESCRIPTION_MAX_LENGTH}
        value={value}
        errors={errors}
        onBlur={onBlur}
        onValueChange={onChange}
      />
      <TextNotes aiNote={aiNote} value={value} max={LISTING_DESCRIPTION_MAX_LENGTH} />
    </div>
  );
}

/** Says the AI wrote the text only once both the title and the description arrived. */
export function useTextStepSubtitle(productId: string): string {
  const summary = useListingAiSummary(productId).data;
  const written =
    summary !== undefined &&
    summary.title.versions.length > 0 &&
    summary.description.versions.length > 0;
  return `${written ? "A IA já escreveu. " : ""}Se quiser mudar algo, é só escrever por cima.`;
}

/** Second step of the publish screen: the AI's title and description, hers to type over. */
export function TextStep({
  form,
  product,
}: {
  readonly form: ListingFormApi;
  readonly product: ListingProduct;
}) {
  return (
    <div className="grid gap-5">
      <form.Field name="title" validators={{ onSubmit: listingTitleSchema }}>
        {(field) => (
          <TitleField
            product={product}
            value={field.state.value}
            errors={field.state.meta.errors}
            onBlur={field.handleBlur}
            onChange={field.handleChange}
          />
        )}
      </form.Field>
      <form.Field name="description" validators={{ onSubmit: listingDescriptionSchema }}>
        {(field) => (
          <DescriptionField
            product={product}
            value={field.state.value}
            errors={field.state.meta.errors}
            onBlur={field.handleBlur}
            onChange={field.handleChange}
          />
        )}
      </form.Field>
    </div>
  );
}

/** Checks the text before leaving its step, and takes the reseller to what is wrong. */
export async function textCanGoOut(form: ListingFormApi): Promise<boolean> {
  const fields = ["title", "description"] as const;
  for (const name of fields) {
    await form.validateField(name, "submit");
  }
  const wrong = fields.find((name) => (form.getFieldMeta(name)?.errors.length ?? 0) > 0);

  if (wrong === undefined) {
    return true;
  }

  document.getElementById(wrong)?.focus();
  return false;
}
