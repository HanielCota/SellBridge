import type { SellableProductModel } from "@sellbridge/database/repositories";
import { formatCentsForInput, parseBrlToCents } from "@sellbridge/shared/money";
import { Link } from "@tanstack/react-router";
import { useId, useState, type FormEvent } from "react";
import { type PublishStore, storesForProducts } from "@/components/catalog/bulk-store-picker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { publishEntryShopeeModel } from "@/features/entry-links/entry-link.functions";
import { errorMessage } from "@/lib/errors";

function fieldValue(fields: FormData, name: string) {
  const value = fields.get(name);
  return typeof value === "string" ? value : "";
}

function useShopeeModelSubmission(model: SellableProductModel) {
  const [pending, setPending] = useState(false);
  const [queued, setQueued] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const prices: { supplierProductId: string; priceCents: number }[] = [];

    for (const { id: supplierProductId } of model.combinations) {
      const priceCents = parseBrlToCents(fieldValue(fields, supplierProductId));

      if (priceCents === null || priceCents === 0) {
        setError("Informe um preço maior que zero para cada variação.");
        const field = event.currentTarget.elements.namedItem(supplierProductId);

        if (field instanceof HTMLElement) {
          field.focus();
        }

        return;
      }

      prices.push({ supplierProductId, priceCents });
    }

    setError(null);
    setPending(true);
    try {
      await publishEntryShopeeModel({
        data: { modelId: model.id, storeId: fieldValue(fields, "store"), prices },
      });
      setQueued(true);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setPending(false);
    }
  }

  return { submit, pending, queued, error };
}

function VariationPrices({ model, id }: { model: SellableProductModel; id: string }) {
  return (
    <fieldset className="space-y-3">
      <legend className="font-medium">Preço de venda de cada variação</legend>
      {model.combinations.map((variant) => (
        <div key={variant.id} className="grid gap-1 sm:max-w-xs">
          <Label htmlFor={`${id}-${variant.id}`}>
            {[variant.color, variant.size].filter(Boolean).join(" · ") || variant.title}
            {variant.stock === 0 ? " (sem estoque)" : ""}
          </Label>
          <Input
            id={`${id}-${variant.id}`}
            name={variant.id}
            type="text"
            inputMode="decimal"
            defaultValue={formatCentsForInput(variant.suggestedPriceCents || undefined)}
            className="min-h-12"
            required
          />
        </div>
      ))}
    </fieldset>
  );
}

function ShopeeStoreField({ stores, id }: { stores: readonly PublishStore[]; id: string }) {
  return (
    <div className="grid gap-1 sm:max-w-xs">
      <Label htmlFor={id}>Loja Shopee</Label>
      <select
        id={id}
        name="store"
        className="min-h-12 rounded-xl border border-field-border bg-field px-3 text-foreground"
        defaultValue={stores.length === 1 ? stores[0]?.id : ""}
        required
      >
        <option value="" disabled>
          Escolha a loja
        </option>
        {stores.map((store) => (
          <option key={store.id} value={store.id}>
            {store.shopName}
          </option>
        ))}
      </select>
    </div>
  );
}

function ShopeeModelForm({
  model,
  stores,
}: {
  model: SellableProductModel;
  stores: readonly PublishStore[];
}) {
  const id = useId();
  const { submit, pending, queued, error } = useShopeeModelSubmission(model);

  return (
    <li className="space-y-3 rounded-2xl border bg-card p-4">
      <h3 className="font-semibold" id={id}>
        {model.title}
      </h3>
      {queued ? (
        <output className="block text-sm">
          Anúncio enviado para publicação.{" "}
          <Link to="/publicacoes" className="font-semibold underline">
            Acompanhar publicação
          </Link>
        </output>
      ) : (
        <details className="space-y-3">
          <summary className="flex min-h-11 cursor-pointer items-center font-medium">
            Conferir variações e preços
          </summary>
          <form aria-labelledby={id} method="post" onSubmit={submit} className="space-y-4">
            <VariationPrices model={model} id={id} />
            {stores.length > 0 ? (
              <>
                <ShopeeStoreField stores={stores} id={`${id}-store`} />
                <Button type="submit" size="lg" disabled={pending}>
                  {pending ? "Enviando anúncio…" : "Publicar na Shopee"}
                </Button>
              </>
            ) : (
              <p className="text-sm text-muted-foreground">
                Conecte uma loja Shopee e escolha este fornecedor em{" "}
                <Link to="/lojas" className="font-semibold underline">
                  Lojas
                </Link>
                .
              </p>
            )}
            {error ? (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            ) : null}
          </form>
        </details>
      )}
    </li>
  );
}

export function ShopeeModels({
  models,
  stores,
}: {
  models: readonly SellableProductModel[];
  stores: readonly PublishStore[];
}) {
  const shopeeStores = stores.filter(({ marketplace }) => marketplace === "shopee");

  return (
    <section aria-labelledby="entry-shopee-models" className="space-y-3">
      <h2 id="entry-shopee-models" className="text-lg font-semibold">
        Produtos com variações
      </h2>
      <p className="text-sm text-muted-foreground">
        Todas as cores e tamanhos de cada produto ficam juntos em um anúncio na Shopee.
      </p>
      <ul className="grid gap-3">
        {models.map((model) => (
          <ShopeeModelForm
            key={model.id}
            model={model}
            stores={storesForProducts([model], shopeeStores)}
          />
        ))}
      </ul>
    </section>
  );
}
