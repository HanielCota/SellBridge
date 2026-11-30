/**
 * Whether the order opened from "Pedidos a caminho" shows. Not while a search runs or the field
 * shows a message: the address drops the order a moment later than the search starts, and in
 * between the old order would flash back on screen.
 */
export function showsOpenedOrder(state: {
  trackOrder: string | undefined;
  searched: string | null;
  looking: boolean;
  fieldError: string | null;
}): boolean {
  return (
    state.trackOrder !== undefined &&
    state.searched === null &&
    !state.looking &&
    state.fieldError === null
  );
}
