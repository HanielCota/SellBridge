import { type NewsEntry, parseNewsEntries } from "./news-entries";

/** Every entry file in `entries/`, bundled with the server at build time. */
const entryFiles: Record<string, unknown> = import.meta.glob("./entries/*.json", {
  eager: true,
  import: "default",
});

export function readNewsEntries(): NewsEntry[] {
  return parseNewsEntries(entryFiles);
}
