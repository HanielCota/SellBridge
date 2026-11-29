import type { PanelFormValues } from "@/features/supplier-panel/catalog/draft-form";
import type { SellerProductFormData } from "@/features/seller-products/use-product-editor";
import { COMMON_ATTRIBUTES } from "@/features/supplier-panel/catalog/draft-form";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { EmojiFreeTextareaField } from "@/components/form/emoji-free-textarea-field";

const FIELDS = [
  { key: "sku", label: "Código" },
  { key: "title", label: "Nome do produto" },
  { key: "cost", label: "Custo por unidade (R$)" },
  { key: "suggestedPrice", label: "Preço de venda (R$)" },
  { key: "stock", label: "Estoque total" },
] as const;
interface FieldsProps {
  values: PanelFormValues;
  onChange: (values: Partial<PanelFormValues>) => void;
}
interface ProductFieldsProps extends FieldsProps {
  reservedStock: number;
  categories: SellerProductFormData["categories"];
  required: readonly { id: string; label: string }[];
}

function TextFields({ values, onChange, reservedStock }: FieldsProps & { reservedStock: number }) {
  return (
    <>
      {FIELDS.map(({ key, label }) => (
        <div key={key} className={key === "title" ? "grid gap-2 sm:col-span-2" : "grid gap-2"}>
          <Label htmlFor={`seller-${key}`}>{label}</Label>
          <Input
            id={`seller-${key}`}
            value={values[key]}
            inputMode={
              key === "stock"
                ? "numeric"
                : key === "cost" || key === "suggestedPrice"
                  ? "decimal"
                  : "text"
            }
            onChange={(event) => onChange({ [key]: event.target.value })}
          />
          {key === "stock" ? (
            <p className="mt-1 text-xs text-muted-foreground">
              {reservedStock === 1
                ? "1 unidade já está separada para pedidos e não entra em novas vendas."
                : `${reservedStock} unidades já estão separadas para pedidos e não entram em novas vendas.`}
            </p>
          ) : null}
        </div>
      ))}
    </>
  );
}

function ProductAttributes({
  values,
  onChange,
  required,
}: FieldsProps & Pick<ProductFieldsProps, "required">) {
  const attributes = [
    ...new Set([...required.map((item) => item.id), ...COMMON_ATTRIBUTES.map((item) => item.id)]),
  ];
  return (
    <details className="sm:col-span-2 rounded-xl border border-border p-4">
      <summary className="cursor-pointer font-medium">
        Dados do marketplace e medidas da embalagem
      </summary>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        {attributes.map((id) => (
          <div key={id} className="grid gap-2">
            <Label htmlFor={`seller-attribute-${id}`}>
              {required.find((item) => item.id === id)?.label ??
                COMMON_ATTRIBUTES.find((item) => item.id === id)?.label ??
                id}
              {required.some((item) => item.id === id) ? " (obrigatório)" : ""}
            </Label>
            <Input
              id={`seller-attribute-${id}`}
              value={values.attributes[id] ?? ""}
              onChange={(event) =>
                onChange({ attributes: { ...values.attributes, [id]: event.target.value } })
              }
            />
          </div>
        ))}
      </div>
    </details>
  );
}

export function ProductFields({
  values,
  onChange,
  categories,
  required,
  reservedStock,
}: ProductFieldsProps) {
  return (
    <div className="grid gap-5 sm:grid-cols-2">
      <TextFields values={values} onChange={onChange} reservedStock={reservedStock} />
      <div className="grid gap-2">
        <Label htmlFor="seller-category">Categoria</Label>
        <Select
          value={values.categoryId === "" ? undefined : values.categoryId}
          onValueChange={(categoryId) => onChange({ categoryId })}
        >
          <SelectTrigger id="seller-category" className="mt-1 w-full">
            <SelectValue placeholder="Escolha uma categoria" />
          </SelectTrigger>
          <SelectContent>
            {categories.map((category) => (
              <SelectItem key={category.id} value={category.id}>
                {category.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="sm:col-span-2">
        <EmojiFreeTextareaField
          id="seller-description"
          label="Descrição"
          rows={6}
          value={values.description}
          errors={[]}
          onValueChange={(description) => onChange({ description })}
        />
      </div>
      <ProductAttributes values={values} onChange={onChange} required={required} />
    </div>
  );
}
