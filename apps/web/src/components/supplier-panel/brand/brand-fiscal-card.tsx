import { formatCnpj } from "@sellbridge/shared/account-documents";
import { formatCep } from "@sellbridge/shared/billing-address";
import { BRAZILIAN_STATES } from "@sellbridge/shared/brazilian-states";
import {
  icmsCodeLabel,
  TAX_REGIME_LABELS,
  TAX_REGIMES,
  type TaxRegime,
} from "@sellbridge/shared/product-fiscal";
import { defaultIcmsCode } from "@sellbridge/shared/supplier-fiscal";
import {
  AVAILABLE_INVOICE_MODELS,
  INVOICE_MODEL_LABELS,
  INVOICE_MODELS,
  type InvoiceModel,
} from "@sellbridge/shared/supplier-invoice";
import { useCallback, type ReactNode } from "react";
import { PRODUCT_ORIGIN_OPTIONS, PRODUCT_UNIT_OPTIONS } from "@/components/form/fiscal-options";
import { firstErrorMessage, TextField } from "@/components/form/form-field";
import { SelectField } from "@/components/form/select-field";
import { TonePill } from "@/components/data/tone-status";
import { SectionCard } from "@/components/layout/section-card";
import { INVOICE_SETUP_ANCHOR } from "@/features/supplier-panel/home/attention-links";
import { cn } from "@/lib/utils";
import type { SupplierFiscalFormValues } from "@/features/admin-suppliers/fiscal-form-values";
import type { CepAddress } from "@/features/cities/cep-lookup";
import { useCepAutofill } from "@/features/cities/use-cep-autofill";

interface BrandFiscalCardProps {
  values: SupplierFiscalFormValues;
  errors: Record<string, string[]>;
  onChange: (change: Partial<SupplierFiscalFormValues>) => void;
  /** Shown under "Venda à ordem" when it is chosen: the supplier's Bling operations. */
  onBehalfOperations?: ReactNode;
  /** "Nota fiscal pelo Bling", shown right under the choice so both live on one screen. */
  invoiceSwitch?: ReactNode;
}

function errorsOf(
  errors: Record<string, string[]>,
  field: keyof SupplierFiscalFormValues,
): string[] {
  return errors[field] ?? [];
}

const REGIME_OPTIONS = TAX_REGIMES.map((regime) => ({
  value: regime,
  label: TAX_REGIME_LABELS[regime],
}));
const STATE_OPTIONS = BRAZILIAN_STATES.map((state) => ({ value: state, label: state }));
function CompanyFields({ values, errors, onChange }: BrandFiscalCardProps) {
  const changeRegime = (next: string) => {
    const regime = TAX_REGIMES.find((option) => option === next) ?? "simples";
    // The other regime's usual code is swapped for this one's; a typed code is kept.
    const usual = values.fiscalIcmsCode === defaultIcmsCode(values.fiscalRegime);
    onChange({
      fiscalRegime: regime,
      ...(usual ? { fiscalIcmsCode: defaultIcmsCode(regime) } : {}),
    });
  };
  return (
    <div className="grid items-start gap-4 sm:grid-cols-2">
      <TextField
        id="brand-fiscal-cnpj"
        label="CNPJ"
        value={values.fiscalCnpj}
        inputMode="numeric"
        placeholder="00.000.000/0000-00"
        errors={errorsOf(errors, "fiscalCnpj")}
        onValueChange={(next) => onChange({ fiscalCnpj: formatCnpj(next) })}
      />
      <TextField
        id="brand-fiscal-legal-name"
        label="Razão social"
        value={values.fiscalLegalName}
        errors={errorsOf(errors, "fiscalLegalName")}
        onValueChange={(fiscalLegalName) => onChange({ fiscalLegalName })}
      />
      <div className="grid gap-2">
        <TextField
          id="brand-fiscal-state-registration"
          label="Inscrição estadual"
          value={values.fiscalStateRegistration}
          errors={errorsOf(errors, "fiscalStateRegistration")}
          onValueChange={(fiscalStateRegistration) => onChange({ fiscalStateRegistration })}
        />
        <p className="text-footnote text-muted-foreground">Não tem? Escreva ISENTO.</p>
      </div>
      <SelectField
        id="brand-fiscal-regime"
        label="Regime tributário"
        value={values.fiscalRegime}
        error={firstErrorMessage(errorsOf(errors, "fiscalRegime"))}
        options={REGIME_OPTIONS}
        onValueChange={changeRegime}
      />
    </div>
  );
}

function useAddressFromCep(onChange: BrandFiscalCardProps["onChange"]) {
  const apply = useCallback(
    (address: CepAddress) =>
      onChange({
        fiscalStreet: address.street,
        fiscalNeighborhood: address.neighborhood,
        fiscalCity: address.city,
        fiscalState: address.state,
        fiscalIbgeCode: address.ibgeCode,
      }),
    [onChange],
  );
  return useCepAutofill(apply);
}

/** The typed address lines after the CEP, with their width on wide screens. */
const ADDRESS_LINES = [
  { key: "fiscalStreet", id: "brand-fiscal-street", label: "Rua", span: "sm:col-span-4" },
  { key: "fiscalNumber", id: "brand-fiscal-number", label: "Número", span: "sm:col-span-2" },
  {
    key: "fiscalComplement",
    id: "brand-fiscal-complement",
    label: "Complemento (opcional)",
    span: "sm:col-span-4",
  },
  {
    key: "fiscalNeighborhood",
    id: "brand-fiscal-neighborhood",
    label: "Bairro",
    span: "sm:col-span-2",
  },
  { key: "fiscalCity", id: "brand-fiscal-city", label: "Cidade", span: "sm:col-span-3" },
] as const;

function CepField({ values, errors, onChange }: BrandFiscalCardProps) {
  const cep = useAddressFromCep(onChange);
  return (
    <div className="grid gap-1 sm:col-span-2">
      <TextField
        id="brand-fiscal-cep"
        label="CEP"
        value={values.fiscalCep}
        inputMode="numeric"
        autoComplete="postal-code"
        errors={errorsOf(errors, "fiscalCep")}
        onValueChange={(next) => {
          const masked = formatCep(next);
          // The old city code goes with the old CEP; the lookup fills the new one.
          onChange({ fiscalCep: masked, fiscalIbgeCode: "" });
          void cep.lookUp(masked);
        }}
      />
      <p aria-live="polite" className="text-footnote text-muted-foreground">
        {cep.message ?? "Digite o CEP: rua, bairro e cidade vêm sozinhos."}
      </p>
    </div>
  );
}

function AddressFields(props: BrandFiscalCardProps) {
  const { values, errors, onChange } = props;
  // A city typed by hand has no IBGE code: the CEP is what fills it.
  const changeLine = (key: (typeof ADDRESS_LINES)[number]["key"], next: string) =>
    onChange(key === "fiscalCity" ? { fiscalCity: next, fiscalIbgeCode: "" } : { [key]: next });
  return (
    <fieldset className="grid items-start gap-4 sm:grid-cols-6">
      <legend className="mb-2 text-sm font-semibold">Endereço fiscal</legend>
      <CepField {...props} />
      {ADDRESS_LINES.map((line) => (
        <div key={line.key} className={line.span}>
          <TextField
            id={line.id}
            label={line.label}
            value={values[line.key]}
            errors={errorsOf(errors, line.key)}
            onValueChange={(next) => changeLine(line.key, next)}
          />
        </div>
      ))}
      <div className="sm:col-span-1">
        <SelectField
          id="brand-fiscal-state"
          label="UF"
          value={values.fiscalState}
          error={firstErrorMessage(errorsOf(errors, "fiscalState"))}
          options={STATE_OPTIONS}
          placeholder="UF"
          onValueChange={(fiscalState) => onChange({ fiscalState, fiscalIbgeCode: "" })}
        />
      </div>
    </fieldset>
  );
}

function FieldNote({ children }: { children: ReactNode }) {
  return <p className="text-xs text-muted-foreground">{children}</p>;
}

/** The sale CFOPs: in the state, and out of it for a final consumer or a company with IE. */
function CfopFields({ values, errors, onChange }: BrandFiscalCardProps) {
  return (
    <>
      <div className="grid gap-1">
        <TextField
          id="brand-fiscal-cfop-in-state"
          label="CFOP dentro do estado"
          value={values.fiscalCfopInState}
          inputMode="numeric"
          errors={errorsOf(errors, "fiscalCfopInState")}
          onValueChange={(fiscalCfopInState) => onChange({ fiscalCfopInState })}
        />
        <FieldNote>
          O código da venda na nota. Ex.: 5101 para produção própria, 5102 para revenda
        </FieldNote>
      </div>
      <div className="grid gap-1">
        <TextField
          id="brand-fiscal-cfop-out-of-state-consumer"
          label="CFOP outro estado · consumidor final"
          value={values.fiscalCfopOutOfStateConsumer}
          inputMode="numeric"
          errors={errorsOf(errors, "fiscalCfopOutOfStateConsumer")}
          onValueChange={(fiscalCfopOutOfStateConsumer) =>
            onChange({ fiscalCfopOutOfStateConsumer })
          }
        />
        <FieldNote>
          Pessoa física ou empresa sem inscrição estadual. Ex.: 6107 para produção própria, 6108
          para revenda
        </FieldNote>
      </div>
      <div className="grid gap-1">
        <TextField
          id="brand-fiscal-cfop-out-of-state"
          label="CFOP outro estado · empresa"
          value={values.fiscalCfopOutOfState}
          inputMode="numeric"
          errors={errorsOf(errors, "fiscalCfopOutOfState")}
          onValueChange={(fiscalCfopOutOfState) => onChange({ fiscalCfopOutOfState })}
        />
        <FieldNote>
          Empresa com inscrição estadual. Ex.: 6101 para produção própria, 6102 para revenda
        </FieldNote>
      </div>
    </>
  );
}

function DefaultsFields({ values, errors, onChange }: BrandFiscalCardProps) {
  const regime: TaxRegime = values.fiscalRegime;
  return (
    <fieldset className="grid items-start gap-4 sm:grid-cols-2">
      <legend className="mb-1 text-sm font-semibold">Padrões dos produtos</legend>
      <p className="text-sm text-muted-foreground sm:col-span-2">
        Valem para todos os produtos. Um produto pode mudar só para ele. Na dúvida, confirme com o
        seu contador.
      </p>
      <CfopFields values={values} errors={errors} onChange={onChange} />
      <div className="grid gap-1">
        <TextField
          id="brand-fiscal-icms-code"
          label={icmsCodeLabel(regime)}
          value={values.fiscalIcmsCode}
          inputMode="numeric"
          errors={errorsOf(errors, "fiscalIcmsCode")}
          onValueChange={(fiscalIcmsCode) => onChange({ fiscalIcmsCode })}
        />
        <FieldNote>Como o ICMS entra na nota. O seu contador informa este número</FieldNote>
      </div>
      <div className="grid gap-1">
        <TextField
          id="brand-fiscal-pis-cofins"
          label="CST PIS/COFINS"
          value={values.fiscalPisCofinsCst}
          inputMode="numeric"
          errors={errorsOf(errors, "fiscalPisCofinsCst")}
          onValueChange={(fiscalPisCofinsCst) => onChange({ fiscalPisCofinsCst })}
        />
        <FieldNote>
          Como o PIS e a COFINS entram na nota. O seu contador informa este número
        </FieldNote>
      </div>
      <SelectField
        id="brand-fiscal-origin"
        label="Origem"
        value={values.fiscalOrigin}
        error={firstErrorMessage(errorsOf(errors, "fiscalOrigin"))}
        options={PRODUCT_ORIGIN_OPTIONS}
        onValueChange={(fiscalOrigin) => onChange({ fiscalOrigin })}
      />
      <SelectField
        id="brand-fiscal-unit"
        label="Unidade"
        value={values.fiscalUnit}
        error={firstErrorMessage(errorsOf(errors, "fiscalUnit"))}
        options={PRODUCT_UNIT_OPTIONS}
        onValueChange={(fiscalUnit) => onChange({ fiscalUnit })}
      />
    </fieldset>
  );
}

const INVOICE_MODEL_DESCRIPTIONS: Readonly<Record<InvoiceModel, string>> = {
  direct: "Você emite uma nota de venda para quem comprou no marketplace.",
  on_behalf:
    "O revendedor que vende como empresa emite a nota de venda para o comprador. Você emite a remessa, que vai na caixa, e a venda para o revendedor. Quem vende como pessoa física continua com a nota direta.",
};

/** The CFOPs of the two venda à ordem notes, already filled with the usual codes. */
function OnBehalfCfopFields({ values, errors, onChange }: BrandFiscalCardProps) {
  const fields = [
    { field: "fiscalOnBehalfShipmentInState", label: "Remessa · dentro do estado" },
    { field: "fiscalOnBehalfShipmentOutOfState", label: "Remessa · outro estado" },
    { field: "fiscalOnBehalfSaleInState", label: "Venda ao revendedor · dentro do estado" },
    { field: "fiscalOnBehalfSaleOutOfState", label: "Venda ao revendedor · outro estado" },
  ] as const;
  return (
    <fieldset className="grid gap-3">
      <legend className="mb-1 text-sm font-semibold">CFOP da venda à ordem</legend>
      <p className="text-sm text-muted-foreground">
        Já vêm com os códigos de costume (5923/6923 e 5119/6119). Se você fabrica os produtos, a
        venda ao revendedor costuma ser 5118/6118: confira com o seu contador.
      </p>
      <div className="grid items-start gap-4 sm:grid-cols-2">
        {fields.map(({ field, label }) => (
          <TextField
            key={field}
            id={`brand-fiscal-${field}`}
            label={label}
            value={values[field]}
            inputMode="numeric"
            errors={errorsOf(errors, field)}
            onValueChange={(value) => onChange({ [field]: value })}
          />
        ))}
      </div>
    </fieldset>
  );
}

/** "Como sai a nota": the choice, and the setup venda à ordem needs once it is chosen. */
function InvoiceModelFields(props: BrandFiscalCardProps) {
  const isOnBehalf = props.values.fiscalInvoiceModel === "on_behalf";
  return (
    <div id={INVOICE_SETUP_ANCHOR} className="grid scroll-mt-24 gap-4">
      <InvoiceModelChoice {...props} />
      {props.invoiceSwitch}
      {isOnBehalf ? props.onBehalfOperations : null}
      {isOnBehalf ? <OnBehalfCfopFields {...props} /> : null}
    </div>
  );
}

function InvoiceModelChoice({ values, onChange }: BrandFiscalCardProps) {
  return (
    <fieldset className="grid gap-3 sm:grid-cols-2">
      <legend className="mb-1 text-sm font-semibold">Como sai a nota</legend>
      {INVOICE_MODELS.map((model) => {
        const available = AVAILABLE_INVOICE_MODELS.includes(model);
        const descriptionId = `brand-invoice-model-${model}-description`;
        return (
          <label
            key={model}
            className={cn(
              "grid grid-cols-[auto_1fr] content-start gap-x-3 gap-y-1 rounded-2xl border p-4 has-checked:border-brand has-checked:ring-1 has-checked:ring-brand has-focus-visible:ring-3 has-focus-visible:ring-ring/50",
              available ? "cursor-pointer" : "cursor-not-allowed text-muted-foreground",
            )}
          >
            <input
              type="radio"
              name="brand-invoice-model"
              value={model}
              checked={values.fiscalInvoiceModel === model}
              disabled={!available}
              aria-describedby={descriptionId}
              onChange={() => onChange({ fiscalInvoiceModel: model })}
              className="mt-1 size-4 accent-brand"
            />
            <span className="flex flex-wrap items-center gap-2 text-sm font-medium">
              {INVOICE_MODEL_LABELS[model]}
              {available ? null : <TonePill tone="muted" label="Em breve" showDot={false} />}
            </span>
            <span id={descriptionId} className="col-start-2 text-sm text-muted-foreground">
              {INVOICE_MODEL_DESCRIPTIONS[model]}
            </span>
          </label>
        );
      })}
    </fieldset>
  );
}

/** "Dados fiscais da empresa": what the supplier's NF-e names, and its products' tax codes. */
export function BrandFiscalCard(props: BrandFiscalCardProps) {
  return (
    <SectionCard
      title="Dados fiscais da empresa"
      description="Vão nas notas fiscais que você emite. Só você e a equipe SellBridge veem."
    >
      <div className="grid gap-6">
        <CompanyFields {...props} />
        <AddressFields {...props} />
        <InvoiceModelFields {...props} />
        <DefaultsFields {...props} />
      </div>
    </SectionCard>
  );
}
