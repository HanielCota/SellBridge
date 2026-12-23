import { FEE_CHANNEL_OWNERS } from "@sellbridge/shared/channel-fees";
import { formatCents } from "@sellbridge/shared/money";
import {
  MANUAL_SALE_CHANNEL_LABELS,
  MANUAL_SALE_CHANNELS,
  type ManualSaleChannel,
} from "@sellbridge/shared/schemas";
import { Link } from "@tanstack/react-router";
import { TextField } from "@/components/form/form-field";
import { MarketplaceMark } from "@/components/stores/marketplace-mark";
import { Button } from "@/components/ui/button";
import {
  addDraftItem,
  draftEstimatedFeeCents,
  draftFeeField,
  type DraftErrors,
  type ManualSaleDraft,
  maskFeeInput,
  removeDraftItem,
  updateDraftItem,
} from "@/features/manual-sales/manual-sale-draft";
import { cn } from "@/lib/utils";
import { ProductSearch, SaleItemRow, SaleItemSummary } from "./manual-sale-products";

export const FEE_ERROR_KEY = "marketplaceFeeCents";
const FEE_FIELD_ID = `manual-sale-${FEE_ERROR_KEY}`;
const FEE_NOTE_ID = "manual-sale-fee-note";

function errorList(message: string | undefined): string[] {
  return message === undefined ? [] : [message];
}

/** Shopee or TikTok Shop as two cards with the logo: one tap, both always in view. */
function ChannelChoice({
  value,
  onChange,
}: {
  value: ManualSaleChannel;
  onChange: (channel: ManualSaleChannel) => void;
}) {
  return (
    <fieldset className="space-y-2">
      <legend className="mb-2 text-subhead font-medium">Onde foi a venda</legend>
      <div id="manual-sale-channel" className="grid grid-cols-2 gap-3">
        {MANUAL_SALE_CHANNELS.map((channel) => (
          <label
            key={channel}
            className={cn(
              "flex min-h-11 cursor-pointer items-center gap-3 rounded-2xl border bg-card p-3 transition-[box-shadow,transform] duration-100 ease-out active:scale-[0.98] motion-reduce:transition-none motion-reduce:active:scale-100",
              "has-[input:focus-visible]:ring-4 has-[input:focus-visible]:ring-ring/30",
              channel === value ? "border-transparent ring-2 ring-selected" : "hover:bg-muted/50",
            )}
          >
            <input
              type="radio"
              name="manualSaleChannel"
              value={channel}
              checked={channel === value}
              onChange={() => onChange(channel)}
              className="sr-only"
            />
            <MarketplaceMark marketplace={channel} className="size-9 rounded-lg" />
            <span className="text-body font-semibold">{MANUAL_SALE_CHANNEL_LABELS[channel]}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** Step 1: where the sale happened, its number and the buyer, as on the channel's order. */
export function SaleStep({
  draft,
  errors,
  knownOrderId,
  onChange,
}: {
  draft: ManualSaleDraft;
  errors: DraftErrors;
  /** The order the reseller already has for the number typed, if the sale was refused for it. */
  knownOrderId: string | null;
  onChange: (patch: Partial<ManualSaleDraft>) => void;
}) {
  const channelLabel = MANUAL_SALE_CHANNEL_LABELS[draft.channel];
  return (
    <div className="space-y-5">
      <ChannelChoice value={draft.channel} onChange={(channel) => onChange({ channel })} />
      <TextField
        id="manual-sale-externalOrderId"
        label="Número do pedido"
        placeholder={`Como aparece no pedido da ${channelLabel}`}
        autoComplete="off"
        value={draft.externalOrderId}
        errors={errorList(errors.externalOrderId)}
        onValueChange={(externalOrderId) => onChange({ externalOrderId })}
      />
      {knownOrderId === null ? null : (
        <Button asChild variant="outline" className="-mt-2 min-h-11">
          <Link to="/pedidos/$orderId" params={{ orderId: knownOrderId }}>
            Abrir este pedido
          </Link>
        </Button>
      )}
      <TextField
        id="manual-sale-buyerName"
        label="Nome do comprador"
        placeholder="Como está na etiqueta"
        autoComplete="off"
        value={draft.buyerName}
        errors={errorList(errors.buyerName)}
        onValueChange={(buyerName) => onChange({ buyerName })}
      />
    </div>
  );
}

/** Step 2: the chosen products on top (how many, for how much), the search below. */
export function ProductsStep({
  draft,
  errors,
  onDraftChange,
}: {
  draft: ManualSaleDraft;
  errors: DraftErrors;
  onDraftChange: (next: ManualSaleDraft) => void;
}) {
  const chosenIds = new Set(draft.items.map((item) => item.productId));
  return (
    <div className="space-y-5">
      {draft.items.length === 0 ? null : (
        <ul aria-label="Produtos da venda" className="grid gap-3">
          {draft.items.map((item, index) => (
            <SaleItemRow
              key={item.productId}
              item={item}
              index={index}
              errors={errors}
              onChange={(patch) => onDraftChange(updateDraftItem(draft, item.productId, patch))}
              onRemove={() => onDraftChange(removeDraftItem(draft, item.productId))}
            />
          ))}
        </ul>
      )}
      <ProductSearch
        error={errors.items}
        chosenIds={chosenIds}
        onAdd={(product) => onDraftChange(addDraftItem(draft, product))}
      />
    </div>
  );
}

/** Where the fee field's value came from: the channel's table, or what the reseller typed. */
function feeNote(draft: ManualSaleDraft, estimate: number | null): string {
  const owner = FEE_CHANNEL_OWNERS[draft.channel];
  if (draft.fee === null) {
    return `Calculada pela tabela ${owner} para estes preços. Confira no pedido ${owner} e corrija se for diferente.`;
  }
  if (estimate === null) {
    return `Valor que você digitou, do pedido ${owner}.`;
  }
  return `Valor que você digitou. Pela tabela ${owner}, daria ${formatCents(estimate)}.`;
}

/**
 * What the channel keeps of the sale, already estimated from its table; the reseller corrects it
 * with the value on the channel's order, and the profit counts it.
 */
function SaleFee({
  draft,
  error,
  onFeeChange,
}: {
  draft: ManualSaleDraft;
  error: string | undefined;
  onFeeChange: (fee: string | null) => void;
}) {
  const estimate = draftEstimatedFeeCents(draft);
  const describedBy = error === undefined ? FEE_NOTE_ID : `${FEE_FIELD_ID}-error ${FEE_NOTE_ID}`;
  return (
    <div className="space-y-2">
      <TextField
        id={FEE_FIELD_ID}
        label={`Taxa ${FEE_CHANNEL_OWNERS[draft.channel]} (R$)`}
        inputMode="numeric"
        value={draftFeeField(draft)}
        errors={errorList(error)}
        aria-describedby={describedBy}
        onValueChange={(typed) => onFeeChange(maskFeeInput(typed))}
      />
      <p id={FEE_NOTE_ID} className="text-footnote text-muted-foreground">
        {feeNote(draft, estimate)}
      </p>
      {draft.fee === null || estimate === null ? null : (
        <Button type="button" variant="outline" size="sm" onClick={() => onFeeChange(null)}>
          Usar o cálculo da tabela
        </Button>
      )}
    </div>
  );
}

/** Step 3: the sale as it will be registered, and the channel's fee to confirm. */
export function ReviewStep({
  draft,
  errors,
  onFeeChange,
}: {
  draft: ManualSaleDraft;
  errors: DraftErrors;
  onFeeChange: (fee: string | null) => void;
}) {
  return (
    <div className="space-y-5">
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 rounded-2xl bg-muted/50 p-4 text-sm">
        <dt className="text-muted-foreground">Onde</dt>
        <dd className="font-medium">{MANUAL_SALE_CHANNEL_LABELS[draft.channel]}</dd>
        <dt className="text-muted-foreground">Pedido</dt>
        <dd className="font-medium wrap-anywhere">{draft.externalOrderId}</dd>
        <dt className="text-muted-foreground">Comprador</dt>
        <dd className="font-medium wrap-anywhere">{draft.buyerName}</dd>
      </dl>
      <ul aria-label="Produtos da venda" className="divide-y rounded-2xl border">
        {draft.items.map((item) => (
          <SaleItemSummary key={item.productId} item={item} />
        ))}
      </ul>
      <SaleFee draft={draft} error={errors[FEE_ERROR_KEY]} onFeeChange={onFeeChange} />
    </div>
  );
}
