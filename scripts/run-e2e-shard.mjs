import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const web = fileURLToPath(new URL("../apps/web/", import.meta.url));
const requireFromWeb = createRequire(new URL("../apps/web/package.json", import.meta.url));
const playwright = requireFromWeb.resolve("@playwright/test/cli");
const [shardArg, countArg, ...extraArgs] = process.argv.slice(2);
const shard = Number(shardArg);
const shardCount = Number(countArg);
if (
  !Number.isSafeInteger(shard) ||
  !Number.isSafeInteger(shardCount) ||
  shard < 1 ||
  shard > shardCount
) {
  throw new Error("Usage: node scripts/run-e2e-shard.mjs <shard> <shard-count> [--list]");
}

// Use Playwright's inventory so newly added specs are included on their first run.
const inventory = spawnSync(process.execPath, [playwright, "test", "--list", "--reporter=json"], {
  cwd: web,
  encoding: "utf8",
  maxBuffer: 16 * 1024 * 1024,
});
if (inventory.error) throw inventory.error;
const report = JSON.parse(inventory.stdout);
if (inventory.status !== 0 || report.suites.length === 0) {
  throw new Error(
    `Unable to collect Playwright tests\n${report.errors.map((error) => error.message).join("\n")}`,
  );
}

function testCount(suite) {
  return (
    suite.specs.reduce((total, spec) => total + spec.tests.length, 0) +
    (suite.suites ?? []).reduce((total, child) => total + testCount(child), 0)
  );
}

// Slowest total per spec across runs 48648681453, 48652452331, 48658799284 and 48662265601.
// Use the high end to avoid grouping files with large runtime swings.
const timings = JSON.parse(
  readFileSync(new URL("./e2e-spec-seconds.json", import.meta.url), "utf8"),
);
const files = new Map();
for (const suite of report.suites) {
  const file = relative(web, join(report.config.rootDir, suite.file)).split(sep).join("/");
  files.set(file, (files.get(file) ?? 0) + testCount(suite));
}

const buckets = Array.from({ length: shardCount }, () => ({ seconds: 0, specs: [], tests: 0 }));
const ordered = [...files]
  .map(([file, tests]) => ({
    file,
    tests,
    seconds: timings[file] ?? 12 * tests,
  }))
  .toSorted(
    (left, right) => right.seconds - left.seconds || left.file.localeCompare(right.file, "en"),
  );

for (const spec of ordered) {
  const bucket = buckets.reduce((lightest, current) =>
    current.seconds < lightest.seconds ? current : lightest,
  );
  bucket.specs.push(spec.file);
  bucket.seconds += spec.seconds;
  bucket.tests += spec.tests;
}

const selected = buckets[shard - 1];
if (selected.specs.length === 0) throw new Error(`Playwright shard ${shard} has no specs`);
process.stdout.write(
  `Playwright shard ${shard}/${shardCount}: ${selected.tests} tests in ${selected.specs.length} files (~${selected.seconds}s total test time)\n`,
);

const temp = mkdtempSync(join(tmpdir(), "sellbridge-e2e-"));
try {
  const list = join(temp, "specs.txt");
  const testRoot = report.config.rootDir;
  const entries = selected.specs.map((file) =>
    relative(testRoot, join(web, file)).split(sep).join("/"),
  );
  writeFileSync(list, entries.join("\n") + "\n");
  const result = spawnSync(
    process.execPath,
    [playwright, "test", "--test-list", list, ...extraArgs],
    {
      cwd: web,
      stdio: "inherit",
    },
  );
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
} finally {
  rmSync(temp, { recursive: true, force: true });
}
