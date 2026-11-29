/** Diagonal sash across the photo's top-right corner, for a card with nothing else there. */
export function SoldOutRibbon() {
  return (
    <span className="pointer-events-none absolute top-5 -right-11 w-40 rotate-[35deg] bg-red-600 py-1 text-center text-xs font-semibold text-white">
      Esgotado
    </span>
  );
}

/** Stock status in the listing card's text content. */
export function SoldOutBadge() {
  return (
    <span className="inline-flex w-fit rounded-full bg-red-600 px-2 py-0.5 text-xs font-semibold text-white">
      Esgotado
    </span>
  );
}

/**
 * Replaces the card's status line while the supplier keeps the product off: sold out (the
 * ribbon already says it, this gives the context) or no longer offered, with what to do.
 */
export function SoldOutFooter({
  label = "Sem estoque no fornecedor",
  detail = null,
  action = null,
  tinted = true,
}: {
  label?: string;
  detail?: string | null;
  /** The one fix the reseller can make here, on the card instead of only inside the menu. */
  action?: React.ReactNode;
  /** A red band across the card; untinted, it is red text under a divider like a status line. */
  tinted?: boolean;
}) {
  const frame = tinted ? "bg-destructive/12 px-4 py-3" : "border-t border-border pt-3";
  return (
    <div className={`space-y-1 text-destructive ${frame}`}>
      <p className="text-footnote font-medium">{label}</p>
      {detail === null ? null : <p className="text-xs">{detail}</p>}
      {/* After the reason, so a narrow card still reads cause, explanation, then the fix. */}
      {action === null ? null : <div className="pt-1.5">{action}</div>}
    </div>
  );
}
