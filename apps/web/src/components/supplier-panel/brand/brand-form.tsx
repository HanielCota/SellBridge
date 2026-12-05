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
import { FilterTabs } from "@/components/data/filter-tabs";
import {
  BRAND_SECTIONS,
  errorCountsBySection,
  type BrandSection,
} from "@/features/supplier-panel/brand/brand-sections";
import { useBrandLogo } from "@/features/supplier-panel/brand/use-brand-logo";
import { useBrandForm, type BrandFormState } from "@/features/supplier-panel/brand/use-brand-form";

const SECTION_LABELS: Readonly<Record<BrandSection, string>> = {
  marca: "Marca",
  "nota-fiscal": "Nota fiscal",
};

interface BrandFormProps {
  readonly brand: SupplierBrand | null;
  readonly account: { email: string; name: string };
  readonly categoryNames: readonly string[];
  readonly onSaved: (brand: SupplierBrand) => void;
  readonly section: BrandSection;
  readonly onSectionChange: (section: BrandSection) => void;
}

/** The two tabs; a tab out of sight counts the fields that still need a look. */
function BrandTabs({
  form,
  section,
  onSectionChange,
}: {
  form: BrandFormState;
  section: BrandSection;
  onSectionChange: (section: BrandSection) => void;
}) {
  const errorCounts = errorCountsBySection(form.errors);
  return (
    <FilterTabs
      legend="Partes da marca"
      value={section}
      tabs={BRAND_SECTIONS.map((value) => ({
        value,
        label: SECTION_LABELS[value],
        count: errorCounts[value] > 0 && value !== section ? errorCounts[value] : undefined,
      }))}
      onChange={onSectionChange}
    />
  );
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
 * "Cadastre sua marca" (no brand yet) or, once it exists, two tabs: "Marca" (the public card
 * with its catalog preview and the private "Pedidos" card) and "Nota fiscal" (the invoice data,
 * filled once). One form spans both, saved from a bar that shows only with changes.
 */
export function BrandForm({
  brand,
  account,
  categoryNames,
  onSaved,
  section,
  onSectionChange,
}: BrandFormProps) {
  const form = useBrandForm({ brand, account, onSaved });
  const logo = useBrandLogo(brand?.logoUrl ?? null);
  if (brand === null) {
    return <NewBrandForm form={form} categoryNames={categoryNames} />;
  }
  return (
    // One column of cards; the public card is wider only for its catalog preview beside the fields.
    <form noValidate onSubmit={form.submit} ref={form.watchForm} className="grid gap-6">
      <BrandTabs form={form} section={section} onSectionChange={onSectionChange} />
      {/* The cards settle in one after another (again on another tab or after "Descartar"). */}
      <fieldset
        key={`${section}-${form.resetCount}`}
        disabled={form.isPending}
        className="motion-grid grid min-w-0 gap-8"
      >
        {section === "marca" ? (
          <>
            <BrandPublicCard
              values={form.values}
              errors={form.errors}
              categoryNames={categoryNames}
              logo={logo}
              onChange={form.change}
            />
            <BrandOrdersCard values={form.values} errors={form.errors} onChange={form.change} />
          </>
        ) : (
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
        )}
      </fieldset>
      <FormErrorAlert message={form.failure} />
      {form.isDirty ? <BrandSaveBar isPending={form.isPending} onDiscard={form.discard} /> : null}
    </form>
  );
}
