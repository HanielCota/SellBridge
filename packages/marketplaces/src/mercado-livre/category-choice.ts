import { stripAccents } from "@sellbridge/shared/text";
import type { FichaAttribute } from "./category-ficha.ts";

function comparable(text: string): string {
  return stripAccents(text).trim().toLowerCase();
}

/** Only a "list" field with options refuses a value; any other takes what the supplier wrote. */
function acceptsAnyValue(definition: FichaAttribute): boolean {
  return definition.value_type !== "list" || definition.values.length === 0;
}

function listsValue(definition: FichaAttribute, value: string): boolean {
  const wanted = comparable(value);
  return definition.values.some((option) => comparable(option.name) === wanted);
}

/**
 * Whether the category's closed lists take every value the supplier filled. Mercado Livre drops
 * a value its list lacks and then refuses the item for missing the field: a boot's "Bota" in
 * sandals, whose "Tipo de calçado" lists only Sandália, Chinelo, Tamanco and Mule.
 */
export function takesSheetValues(
  definitions: readonly FichaAttribute[],
  provided: Readonly<Record<string, string>>,
): boolean {
  return definitions.every((definition) => {
    const value = (provided[definition.id] ?? "").trim();
    return value === "" || acceptsAnyValue(definition) || listsValue(definition, value);
  });
}
