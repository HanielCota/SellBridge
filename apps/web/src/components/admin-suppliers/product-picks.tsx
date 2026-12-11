import { createContext, use } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import type { PickedProduct, ProductPicks } from "@/features/admin-suppliers/product-selection";

/** What the select cells need from the list: the picks and the two ways to change them. */
export interface ProductPicksContext {
  picks: ProductPicks;
  onToggle: (product: PickedProduct) => void;
  onTogglePage: (page: readonly PickedProduct[], checked: boolean) => void;
}

/**
 * Handed to the cells through context: a column definition rebuilt on every render remounts its
 * cells, and a tap landing mid-remount would be lost.
 */
export const ProductPicksValue = createContext<ProductPicksContext | null>(null);

function useProductPicks(): ProductPicksContext {
  const context = use(ProductPicksValue);
  if (context === null) {
    throw new Error("useProductPicks must be used inside ProductPicksValue");
  }
  return context;
}

export function SelectPageCheckbox({ page }: { page: readonly PickedProduct[] }) {
  const { picks, onTogglePage } = useProductPicks();
  const allChecked = page.length > 0 && page.every((product) => picks.has(product.id));
  return (
    <Checkbox
      checked={allChecked}
      disabled={page.length === 0}
      onCheckedChange={(checked) => onTogglePage(page, checked === true)}
      aria-label="Selecionar todos desta página"
    />
  );
}

export function SelectProductCheckbox({ product }: { product: PickedProduct }) {
  const { picks, onToggle } = useProductPicks();
  return (
    <Checkbox
      checked={picks.has(product.id)}
      onCheckedChange={() => onToggle(product)}
      aria-label={`Selecionar ${product.title}`}
    />
  );
}

/** The products a bulk action left as they were, each with the reason, until dismissed. */
export function RefusedProducts({
  title,
  refused,
  onDismiss,
}: {
  title: string;
  refused: readonly { title: string; reason: string }[];
  onDismiss: () => void;
}) {
  if (refused.length === 0) {
    return null;
  }
  return (
    <output className="block border-b border-border px-5 py-3">
      <Alert>
        <AlertTitle>{title}</AlertTitle>
        <AlertDescription>
          <ul className="mt-1 grid gap-1">
            {refused.map((item) => (
              <li key={item.title + item.reason}>
                <span className="font-medium text-foreground">{item.title}:</span> {item.reason}
              </li>
            ))}
          </ul>
          <Button variant="ghost" size="sm" className="mt-2 -ml-2" onClick={onDismiss}>
            Fechar aviso
          </Button>
        </AlertDescription>
      </Alert>
    </output>
  );
}
