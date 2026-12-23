import { pluralize } from "./listing-count";

/** Where the listing goes, and that it leaves by itself once the AI finishes. */
export function publishedMessage(storeNames: readonly string[], waitsForAi: boolean): string {
  const [only] = storeNames;
  const place =
    storeNames.length === 1 && only !== undefined
      ? `na ${only}`
      : `em ${pluralize(storeNames.length, "loja", "lojas")}`;
  return waitsForAi
    ? `O anúncio vai ao ar ${place} assim que a capa ficar pronta.`
    : `O anúncio está indo ao ar ${place}.`;
}
