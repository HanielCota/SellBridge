import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/*
 * Screens import `*.functions.ts` files, and the build strips only the bodies of `createServerFn`
 * handlers from the browser copy. A plain exported function there keeps its imports (the database,
 * `node:net`) in the browser bundle, which broke `/admin/conexoes` with "BlockList is not a
 * constructor". Helpers that run on the server belong in a `.server.ts` file.
 */
const SOURCE_ROOT = fileURLToPath(new URL("../../", import.meta.url));
/** Test files end in `.test.ts`, so this never matches them. */
const SERVER_FUNCTIONS_FILE = /\.functions\.ts$/;
const PLAIN_FUNCTION_EXPORT =
  /^export\s+(async\s+)?function\s+(\w+)|^export\s+const\s+(\w+)\s*=\s*async\b/gm;
/** Reading every source file synchronously can pass the default 5 s in a busy run. */
const SCAN_TIMEOUT_IN_MS = 30_000;

function serverFunctionFiles(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) {
      return serverFunctionFiles(path);
    }
    return SERVER_FUNCTIONS_FILE.test(entry.name) ? [path] : [];
  });
}

function plainFunctionExports(path: string): string[] {
  const source = readFileSync(path, "utf8");
  const where = relative(SOURCE_ROOT, path).split(sep).join("/");
  return [...source.matchAll(PLAIN_FUNCTION_EXPORT)].map(
    (match) => `${where}: ${match[2] ?? match[3] ?? match[0]}`,
  );
}

describe("server function files", () => {
  it(
    "export no plain functions that would keep server code in the browser bundle",
    () => {
      const files = serverFunctionFiles(SOURCE_ROOT);

      const offenders = files.flatMap(plainFunctionExports);

      expect(files.length).toBeGreaterThan(0);
      expect(offenders).toEqual([]);
    },
    SCAN_TIMEOUT_IN_MS,
  );
});
