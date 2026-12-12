import { UndoLeftIcon } from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";
import {
  LISTING_DESCRIPTION_MAX_LENGTH,
  LISTING_TITLE_MAX_LENGTH,
} from "@sellbridge/shared/schemas";
import { type ReactNode } from "react";
import { TextField } from "@/components/form/form-field";
import { EmojiFreeTextareaField } from "@/components/form/emoji-free-textarea-field";
import { ListingAiDescription } from "@/components/listing-ai/listing-ai-description";
import { ListingAiTitle } from "@/components/listing-ai/listing-ai-title";
import { cn } from "@/lib/utils";
import { TERM_HINTS } from "@/components/icons/action-icons";
import { HintedText } from "@/components/ui/hint";
import { type ListingProduct } from "@/features/listings/listing-form-schema";
import { type ListingFormApi } from "@/features/listings/use-listing-form";

/** Small text action beside a field label, such as a character count or "Restaurar original". */
function FieldAside({ children }: { children: ReactNode }) {
  return (
    <span className="absolute top-0 right-0 flex h-5 items-center gap-3 text-xs text-muted-foreground tabular-nums">
      {children}
    </span>
  );
}

/** "42/60", turning red when a supplier's text already arrives over the limit. */
function CharacterCount({ value, max }: { value: string; max: number }) {
  const length = value.trim().length;
  return (
    <HintedText
      label={TERM_HINTS.characterLimit}
      className={cn(length > max && "font-medium text-destructive")}
    >
      {length.toLocaleString("pt-BR")}/{max.toLocaleString("pt-BR")}
    </HintedText>
  );
}

export function ListingTextFields({
  form,
  product,
}: {
  readonly form: ListingFormApi;
  readonly product: ListingProduct;
}) {
  return (
    <>
      <form.Field name="title">
        {(field) => (
          <div className="relative">
            <TextField
              id="title"
              label="Título"
              maxLength={LISTING_TITLE_MAX_LENGTH}
              value={field.state.value}
              errors={field.state.meta.errors}
              onBlur={field.handleBlur}
              onValueChange={field.handleChange}
            />
            <FieldAside>
              <CharacterCount value={field.state.value} max={LISTING_TITLE_MAX_LENGTH} />
            </FieldAside>
            <ListingAiTitle
              productId={product.id}
              currentTitle={field.state.value}
              supplierTitle={product.title}
              onUse={field.handleChange}
            />
          </div>
        )}
      </form.Field>
      <ListingDescriptionField form={form} product={product} />
    </>
  );
}

/** The description, with the AI rewrite (automatic text, button, versions) right under it. */
function ListingDescriptionField({
  form,
  product,
}: {
  readonly form: ListingFormApi;
  readonly product: ListingProduct;
}) {
  return (
    <form.Field name="description">
      {(field) => (
        <div>
          <div className="relative">
            <EmojiFreeTextareaField
              id="description"
              label="Descrição"
              rows={4}
              maxLength={LISTING_DESCRIPTION_MAX_LENGTH}
              value={field.state.value}
              errors={field.state.meta.errors}
              onBlur={field.handleBlur}
              onValueChange={field.handleChange}
            />
            <FieldAside>
              {field.state.value === product.description ? null : (
                <button
                  type="button"
                  onClick={() => field.handleChange(product.description)}
                  className="flex items-center gap-1 rounded-md transition-colors outline-none animate-in fade-in hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
                >
                  <Icon icon={UndoLeftIcon} className="size-3.5" aria-hidden="true" />
                  Restaurar original
                </button>
              )}
              <CharacterCount value={field.state.value} max={LISTING_DESCRIPTION_MAX_LENGTH} />
            </FieldAside>
          </div>
          <ListingAiDescription
            productId={product.id}
            currentDescription={field.state.value}
            supplierDescription={product.description}
            onUse={field.handleChange}
          />
        </div>
      )}
    </form.Field>
  );
}
