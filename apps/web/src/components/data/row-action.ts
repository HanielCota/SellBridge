/** Every row action in an order list shares one width, so the buttons line up down the list. */
export const ROW_ACTION_WIDTH = "min-w-48";

/**
 * A touch darker than the shared muted fill of `outline` buttons, which read as disabled beside a
 * green button or on a white card.
 */
export const SECONDARY_ACTION_FILL =
  "bg-[color-mix(in_oklch,var(--muted),var(--foreground)_5%)] hover:bg-[color-mix(in_oklch,var(--muted),var(--foreground)_10%)]";

/** A secondary row action in an order list ("Abrir pedido", "Ver rastreio"). */
export const SECONDARY_ROW_ACTION = `${ROW_ACTION_WIDTH} ${SECONDARY_ACTION_FILL}`;
