/** Every row action in an order list shares one width, so the buttons line up down the list. */
export const ROW_ACTION_WIDTH = "min-w-48";

/**
 * A secondary row action ("Abrir pedido", "Ver rastreio"): a touch darker than the shared muted
 * fill, which read as disabled beside the green button.
 */
export const SECONDARY_ROW_ACTION = `${ROW_ACTION_WIDTH} bg-[color-mix(in_oklch,var(--muted),var(--foreground)_5%)] hover:bg-[color-mix(in_oklch,var(--muted),var(--foreground)_10%)]`;
