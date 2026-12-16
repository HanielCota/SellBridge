import { HomePhoto } from "@/components/supplier-panel/home/home-list";
import { displayBuyerName } from "@/features/orders/buyer-name";

export interface ParcelItem {
  title: string;
  sku: string;
  quantity: number;
  imageUrl: string | null;
}

/** Each item with its photo, name in full, SKU and quantity: the packer picks by sight. */
export function ParcelItems({ items }: { items: readonly ParcelItem[] }) {
  if (items.length === 0) {
    return <p className="text-footnote text-muted-foreground">Sem itens</p>;
  }
  return (
    <ul className="space-y-2 pt-1">
      {items.map((item, index) => (
        <li key={`${item.sku}-${index}`} className="flex items-center gap-2.5">
          <HomePhoto imageUrl={item.imageUrl} title={item.title} quantity={item.quantity} />
          <span className="min-w-0 text-footnote break-words">
            <span className="font-medium">
              {item.quantity}× {item.title}
            </span>
            {item.sku === "" ? null : (
              <span className="block text-caption text-muted-foreground">SKU {item.sku}</span>
            )}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Who sold the parcel and who bought it, each with its written label. */
export function ParcelParties({
  reseller,
  buyerName,
  marketplace,
}: {
  reseller: string;
  buyerName: string | null;
  marketplace: string;
}) {
  return (
    <dl className="space-y-0.5 text-footnote">
      <div className="flex gap-1">
        <dt className="shrink-0 text-muted-foreground">Revendedor:</dt>
        <dd className="min-w-0 font-medium break-words">{reseller}</dd>
      </div>
      <div className="flex gap-1">
        <dt className="shrink-0 text-muted-foreground">Cliente:</dt>
        <dd className="min-w-0 break-words">{displayBuyerName(buyerName, marketplace)}</dd>
      </div>
    </dl>
  );
}
