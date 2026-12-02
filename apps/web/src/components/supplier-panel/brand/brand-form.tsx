import type { SupplierBrand } from "@sellbridge/database/repositories";
import { FormErrorAlert, PendingSubmitButton } from "@/components/form/form-feedback";
import { SectionCard } from "@/components/layout/section-card";
import { BrandFiscalCard } from "@/components/supplier-panel/brand/brand-fiscal-card";
import { BrandIdentityFields } from "@/components/supplier-panel/brand/brand-identity-fields";
import { BrandOrdersCard } from "@/components/supplier-panel/brand/brand-orders-card";
import { BrandPublicCard } from "@/components/supplier-panel/brand/brand-public-card";
import { BrandSaveBar } from "@/components/supplier-panel/brand/brand-save-bar";
import { OnBehalfOperations } from "@/components/supplier-panel/brand/on-behalf-operations";
import { BrandInvoiceSwitch } from "@/components/supplier-panel/brand/brand-invoice-switch";
import { useBrandForm, type BrandFormState } from "@/features/supplier-panel/brand/use-brand-form";

interface BrandFormProps {
  readonly brand: SupplierBrand | null;
  readonly account: { email: string; name: string };
  readonly categoryNames: readonly string[];
  readonly onSaved: (brand: SupplierBrand) => void;
}

/** "Cadastre sua marca": only what resellers need to find the brand; the rest comes later. */
function NewBrandForm({
  form,
  categoryNames,
}: {
  form: BrandFormState;
  categoryNames: readonly string[];
}) {
  return (
    <div className="motion-rise max-w-2xl">
      <SectionCard
        title="Cadastre sua marca"
        description="É assim que os revendedores conhecem você. Depois, você cadastra os produtos."
      >
        <form noValidate onSubmit={form.submit} ref={form.watchForm}>
          <fieldset disabled={form.isPending} className="grid gap-4">
            <BrandIdentityFields
              values={form.values}
              errors={form.errors}
              categoryNames={categoryNames}
              onChange={form.change}
            />
            <FormErrorAlert message={form.failure} />
            <div>
              <PendingSubmitButton
                isPending={form.isPending}
                idleLabel="Cadastrar marca"
                pendingLabel="Salvando…"
              />
            </div>
          </fieldset>
        </form>
      </SectionCard>
    </div>
  );
}

/**
 * "Cadastre sua marca" (no brand yet) or, once it exists, the public card with its catalog
 * preview plus the private "Pedidos" card, saved from a bar that shows only with changes.
 */
export function BrandForm({ brand, account, categoryNames, onSaved }: BrandFormProps) {
  const form = useBrandForm({ brand, account, onSaved });
  if (brand === null) {
    return <NewBrandForm form={form} categoryNames={categoryNames} />;
  }
  return (
    // One column of cards; the public card is wider only for its catalog preview beside the fields.
    <form noValidate onSubmit={form.submit} ref={form.watchForm} className="grid gap-8">
      {/* The cards settle in one after another (again after "Descartar", which rebuilds them). */}
      <fieldset
        key={form.resetCount}
        disabled={form.isPending}
        className="motion-grid grid min-w-0 gap-8"
      >
        <BrandPublicCard
          values={form.values}
          errors={form.errors}
          categoryNames={categoryNames}
          logoUrl={brand.logoUrl}
          onChange={form.change}
        />
        <BrandOrdersCard values={form.values} errors={form.errors} onChange={form.change} />
        <BrandFiscalCard
          values={form.values}
          errors={form.errors}
          onChange={form.change}
          onBehalfOperations={<OnBehalfOperations supplierId={brand.id} />}
          invoiceSwitch={
            <BrandInvoiceSwitch
              supplierId={brand.id}
              invoiceModel={form.values.fiscalInvoiceModel}
            />
          }
        />
      </fieldset>
      <FormErrorAlert message={form.failure} />
      {form.isDirty ? <BrandSaveBar isPending={form.isPending} onDiscard={form.discard} /> : null}
    </form>
  );
}
