import { freeText, isoDateSchema } from "@sellbridge/shared/schemas";
import { z } from "zod";

/** Longest entry: one or two short sentences, so the list stays quick to read. */
export const MAX_NEWS_TEXT_LENGTH = 280;

function isRealDay(value: string): boolean {
  const day = new Date(`${value}T12:00:00Z`);
  return !Number.isNaN(day.getTime()) && day.toISOString().startsWith(value);
}

export const newsEntrySchema = z.strictObject({
  date: isoDateSchema.refine(isRealDay, "Data que não existe no calendário"),
  text: freeText()
    .trim()
    .min(1, "Texto vazio")
    .max(MAX_NEWS_TEXT_LENGTH, `Texto com mais de ${MAX_NEWS_TEXT_LENGTH} caracteres`),
});

export type NewsEntry = z.infer<typeof newsEntrySchema>;

export class InvalidNewsEntryError extends Error {
  constructor(fileName: string, reason: string) {
    super(`Invalid news entry ${fileName}: ${reason}`);
    this.name = "InvalidNewsEntryError";
  }
}

/**
 * Validates every entry file (keyed by its path) and returns them newest first. Entries of the
 * same day keep a stable order by file name, newest name first. A broken file fails loudly so the
 * PR that added it fails its tests instead of hiding the entry.
 */
export function parseNewsEntries(files: Readonly<Record<string, unknown>>): NewsEntry[] {
  const parsed: { entry: NewsEntry; fileName: string }[] = [];
  for (const [fileName, content] of Object.entries(files)) {
    const result = newsEntrySchema.safeParse(content);
    if (!result.success) {
      throw new InvalidNewsEntryError(fileName, z.prettifyError(result.error));
    }
    parsed.push({ entry: result.data, fileName });
  }
  return parsed
    .toSorted(
      (first, second) =>
        second.entry.date.localeCompare(first.entry.date) ||
        second.fileName.localeCompare(first.fileName),
    )
    .map(({ entry }) => entry);
}

export interface NewsDay {
  readonly date: string;
  readonly texts: readonly string[];
}

/** Groups entries already sorted newest first into one block per day, keeping that order. */
export function groupNewsByDay(entries: readonly NewsEntry[]): NewsDay[] {
  const days: { date: string; texts: string[] }[] = [];
  for (const entry of entries) {
    const last = days.at(-1);
    if (last !== undefined && last.date === entry.date) {
      last.texts.push(entry.text);
      continue;
    }
    days.push({ date: entry.date, texts: [entry.text] });
  }
  return days;
}

const longDay = new Intl.DateTimeFormat("pt-BR", { dateStyle: "long", timeZone: "UTC" });

/** "2026-12-16" as "16 de dezembro de 2026"; the entry's day, with no time zone shift. */
export function formatNewsDay(date: string): string {
  return longDay.format(new Date(`${date}T12:00:00Z`));
}
