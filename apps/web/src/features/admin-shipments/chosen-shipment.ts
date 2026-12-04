/**
 * The parcel the tracking panel shows after a row is pressed: pressing the chosen row again
 * closes the panel, any other row opens that one.
 */
export function toggleChosenShipment(
  current: string | undefined,
  pressed: string,
): string | undefined {
  if (current === pressed) {
    return undefined;
  }
  return pressed;
}
