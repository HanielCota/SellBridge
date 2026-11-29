import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { findIconWeightViolations } from "./icon-weight-scanner.ts";

const ROOT = join("apps", "web", "src");
const IGNORED_DIRECTORIES = new Set(["node_modules", "dist", ".output", ".tanstack"]);

async function* walkComponents(directory: string): AsyncGenerator<string> {
  const entries = await readdir(directory, { withFileTypes: true });
  for (const entry of entries) {
    if (IGNORED_DIRECTORIES.has(entry.name)) {
      continue;
    }
    const fullPath = join(directory, entry.name);
    if (entry.isDirectory()) {
      yield* walkComponents(fullPath);
      continue;
    }
    if (fullPath.endsWith(".tsx")) {
      yield fullPath;
    }
  }
}

async function main(): Promise<void> {
  let fileCount = 0;
  let violationCount = 0;
  for await (const file of walkComponents(ROOT)) {
    fileCount += 1;
    const source = await readFile(file, "utf8");
    for (const violation of findIconWeightViolations(source)) {
      violationCount += 1;
      process.stderr.write(
        `${relative(".", file)}:${violation.line}  ${violation.element} uses a disallowed weight="${violation.weight}"\n`,
      );
    }
  }
  if (violationCount > 0) {
    process.stderr.write(
      `\n${violationCount} icon weight violation(s). See docs/ICONES-ESTILO.md.\n`,
    );
    process.exitCode = 1;
    return;
  }
  process.stdout.write(`check:icons passed (${fileCount} files checked)\n`);
}

await main();
