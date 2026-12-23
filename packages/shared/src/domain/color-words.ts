import { stripAccents } from "./text.ts";

/** Colours whose word follows the product's gender and number: "preto", "preta", "pretos". */
const INFLECTED_COLORS = [
  "preto",
  "branco",
  "vermelho",
  "amarelo",
  "roxo",
  "dourado",
  "prateado",
  "claro",
  "escuro",
] as const;

const FIXED_COLORS = [
  "azul",
  "verde",
  "rosa",
  "marrom",
  "bege",
  "cinza",
  "laranja",
  "vinho",
  "lilas",
  "nude",
  "caramelo",
  "pink",
  "bordo",
  "marsala",
  "grafite",
  "chumbo",
  "marinho",
  "turquesa",
  "creme",
  "coral",
  "mostarda",
  "salmao",
  "violeta",
  "prata",
  "ouro",
  "cafe",
  "terracota",
  "fucsia",
  "caqui",
] as const;

/** The AI writes in Portuguese, so a supplier's "black" comes back as "preto": the same colour. */
const TRANSLATED_COLORS = [
  ["black", "preto"],
  ["white", "branco"],
  ["red", "vermelho"],
  ["blue", "azul"],
  ["green", "verde"],
  ["gold", "dourado"],
  ["silver", "prateado"],
] as const;

const COLOR_OF_WORD: ReadonlyMap<string, string> = new Map([
  ...INFLECTED_COLORS.flatMap((color) => {
    const stem = color.slice(0, -1);
    return ["o", "a", "os", "as"].map((ending) => [`${stem}${ending}`, color] as const);
  }),
  ...FIXED_COLORS.flatMap((color) => [[color, color] as const, [`${color}s`, color] as const]),
  ...TRANSLATED_COLORS,
  ["azuis", "azul"],
  ["marrons", "marrom"],
]);

/** The colours a text names, each once and in one form: "Bolsas pretas" gives "preto". */
export function colorsIn(text: string): ReadonlySet<string> {
  const words = stripAccents(text)
    .toLowerCase()
    .split(/[^\p{L}]+/u);
  return new Set(
    words.map((word) => COLOR_OF_WORD.get(word)).filter((color) => color !== undefined),
  );
}

/** Whether every colour the text names is also named by the source. */
export function hasOnlyColorsOf(text: string, source: string): boolean {
  const sourceColors = colorsIn(source);
  return [...colorsIn(text)].every((color) => sourceColors.has(color));
}
