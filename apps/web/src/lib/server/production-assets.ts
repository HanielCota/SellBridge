import { createHash, randomUUID } from "node:crypto";
import {
  copyFile,
  link,
  mkdir,
  readFile,
  readdir,
  rename,
  stat,
  unlink,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { logger } from "@sellbridge/shared/logger";
import { staticMiddleware } from "srvx/static";
import type { ServerMiddleware } from "srvx";
import { z } from "zod";

/** A tab opened on any release that was live in this window can still lazy-load its chunks. */
const ASSET_RETENTION_IN_MS = 7 * 24 * 60 * 60 * 1000;
/** The current and the previous release are kept whatever their age. */
const ALWAYS_KEPT_RELEASES = 2;
const RELEASES_DIRECTORY = "releases";
const TRACKING_MARKER = "tracking-since.txt";

const releaseManifestSchema = z.object({
  startedAt: z.iso.datetime(),
  files: z.array(z.string()),
});

interface ArchivedRelease {
  readonly manifestName: string;
  readonly startedAtInMs: number;
  readonly files: readonly string[];
}

class UnreadableReleaseError extends Error {
  constructor(manifestName: string) {
    super(`Release manifest ${manifestName} is unreadable; old assets were not pruned`);
    this.name = "UnreadableReleaseError";
  }
}

function isMissing(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

/** Relative file paths (with "/") under a directory; an absent directory has none. */
async function listFiles(directory: string, prefix = ""): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true }).catch((error: unknown) => {
    if (isMissing(error)) return [];
    throw error;
  });
  const files: string[] = [];
  for (const entry of entries) {
    const relativePath = `${prefix}${entry.name}`;
    if (entry.isDirectory()) {
      files.push(...(await listFiles(join(directory, entry.name), `${relativePath}/`)));
      continue;
    }
    if (entry.isFile()) files.push(relativePath);
  }
  return files;
}

/**
 * Windows refuses a rename onto a file another process is replacing at that instant (EPERM,
 * EACCES or EBUSY); the target is free again a few milliseconds later.
 */
const RENAME_BUSY_CODES = new Set(["EPERM", "EACCES", "EBUSY"]);
const RENAME_ATTEMPTS = 8;
const RENAME_RETRY_STEP_IN_MS = 10;

function isRenameBusy(error: unknown): boolean {
  return error instanceof Error && "code" in error && RENAME_BUSY_CODES.has(String(error.code));
}

async function renameWhenFree(from: string, to: string): Promise<void> {
  for (let attempt = 1; attempt < RENAME_ATTEMPTS; attempt += 1) {
    try {
      await rename(from, to);
      return;
    } catch (error) {
      if (!isRenameBusy(error)) throw error;
      await delay(attempt * RENAME_RETRY_STEP_IN_MS);
    }
  }
  await rename(from, to);
}

async function writeAtomically(path: string, contents: string): Promise<void> {
  const temporaryPath = `${path}.${randomUUID()}.tmp`;
  await writeFile(temporaryPath, contents);
  await renameWhenFree(temporaryPath, path);
}

/** Written before the copy, so every archived file belongs to a recorded release. */
async function recordRelease(
  archiveDirectory: string,
  files: readonly string[],
  now: Date,
): Promise<void> {
  const releasesDirectory = join(archiveDirectory, RELEASES_DIRECTORY);
  await mkdir(releasesDirectory, { recursive: true });
  await writeFile(join(releasesDirectory, TRACKING_MARKER), now.toISOString(), {
    flag: "wx",
  }).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "EEXIST") throw error;
  });
  const sortedFiles = files.toSorted();
  const releaseId = createHash("sha256").update(sortedFiles.join("\n")).digest("hex").slice(0, 16);
  const manifest = JSON.stringify({ startedAt: now.toISOString(), files: sortedFiles });
  await writeAtomically(join(releasesDirectory, `${releaseId}.json`), manifest);
}

async function readTrackingStartInMs(releasesDirectory: string): Promise<number | null> {
  const contents = await readFile(join(releasesDirectory, TRACKING_MARKER), "utf8").catch(
    (error: unknown) => {
      if (isMissing(error)) return null;
      throw error;
    },
  );
  if (contents === null) return null;
  const startedAtInMs = new Date(contents.trim()).getTime();
  if (Number.isNaN(startedAtInMs)) return null;
  return startedAtInMs;
}

async function readReleases(releasesDirectory: string): Promise<ArchivedRelease[]> {
  const manifestNames = (await readdir(releasesDirectory)).filter((name) => name.endsWith(".json"));
  const releases: ArchivedRelease[] = [];
  for (const manifestName of manifestNames) {
    const contents = await readFile(join(releasesDirectory, manifestName), "utf8");
    const parsed = releaseManifestSchema.safeParse(JSON.parse(contents));
    if (!parsed.success) throw new UnreadableReleaseError(manifestName);
    const startedAtInMs = new Date(parsed.data.startedAt).getTime();
    releases.push({ manifestName, startedAtInMs, files: parsed.data.files });
  }
  return releases.toSorted((first, second) => second.startedAtInMs - first.startedAtInMs);
}

/**
 * Keeps the newest releases and every release still live inside the retention window:
 * a release stays live until the next newer one starts.
 */
function selectKeptReleases<Release extends { readonly startedAtInMs: number }>(
  releasesNewestFirst: readonly Release[],
  nowInMs: number,
): Release[] {
  const windowStartInMs = nowInMs - ASSET_RETENTION_IN_MS;
  return releasesNewestFirst.filter((release, index) => {
    if (index < ALWAYS_KEPT_RELEASES) return true;
    const replacedBy = releasesNewestFirst[index - 1];
    if (replacedBy === undefined) return true;
    return replacedBy.startedAtInMs >= windowStartInMs;
  });
}

async function deleteUnkeptAssets(
  assetsDirectory: string,
  keptFiles: ReadonlySet<string>,
  nowInMs: number,
): Promise<number> {
  let deletedFiles = 0;
  for (const file of await listFiles(assetsDirectory)) {
    if (keptFiles.has(file)) continue;
    const path = join(assetsDirectory, file);
    const info = await stat(path).catch((error: unknown) => {
      if (isMissing(error)) return null;
      throw error;
    });
    if (info === null || nowInMs - info.mtimeMs < ASSET_RETENTION_IN_MS) continue;
    await unlink(path).catch((error: unknown) => {
      if (!isMissing(error)) throw error;
    });
    deletedFiles += 1;
  }
  return deletedFiles;
}

async function pruneArchive(archiveDirectory: string, nowInMs: number): Promise<void> {
  const releasesDirectory = join(archiveDirectory, RELEASES_DIRECTORY);
  const trackingStartInMs = await readTrackingStartInMs(releasesDirectory);
  // Releases from before tracking have no manifest: wait until all of them left the window.
  if (trackingStartInMs === null || nowInMs - trackingStartInMs < ASSET_RETENTION_IN_MS) return;
  const releases = await readReleases(releasesDirectory);
  if (releases.length < ALWAYS_KEPT_RELEASES) return;
  const keptReleases = selectKeptReleases(releases, nowInMs);
  const keptFiles = new Set(keptReleases.flatMap((release) => release.files));
  const deletedFiles = await deleteUnkeptAssets(
    join(archiveDirectory, "assets"),
    keptFiles,
    nowInMs,
  );
  const keptManifests = new Set(keptReleases.map((release) => release.manifestName));
  const droppedReleases = releases.filter((release) => !keptManifests.has(release.manifestName));
  // Manifests go last, so an interrupted run retries the same files next time.
  for (const release of droppedReleases) {
    await unlink(join(releasesDirectory, release.manifestName)).catch((error: unknown) => {
      if (!isMissing(error)) throw error;
    });
  }
  logger.info("web_assets.pruned", {
    deletedFiles,
    droppedReleases: droppedReleases.length,
    keptReleases: keptReleases.length,
  });
}

async function copyDirectory(source: string, destination: string): Promise<void> {
  await mkdir(destination, { recursive: true });
  for (const entry of await readdir(source, { withFileTypes: true })) {
    const sourcePath = join(source, entry.name);
    const destinationPath = join(destination, entry.name);
    if (entry.isDirectory()) {
      await copyDirectory(sourcePath, destinationPath);
      continue;
    }
    if (!entry.isFile()) continue;
    const temporaryPath = join(destination, `.${randomUUID()}.tmp`);
    try {
      await copyFile(sourcePath, temporaryPath);
      await link(temporaryPath, destinationPath).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== "EEXIST") throw error;
      });
    } finally {
      await unlink(temporaryPath).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error;
      });
    }
  }
}

/**
 * Publish complete files atomically, without replacing assets another container serves, then
 * delete archived assets that no release live in the last seven days can still request.
 */
export async function retainAssets(
  clientDirectory: string,
  archiveDirectory: string,
  now: Date = new Date(),
): Promise<void> {
  // Only generated assets are archived. User uploads and public HTML never enter this tree.
  const currentAssets = join(clientDirectory, "assets");
  await recordRelease(archiveDirectory, await listFiles(currentAssets), now);
  await copyDirectory(currentAssets, join(archiveDirectory, "assets"));
  try {
    await pruneArchive(archiveDirectory, now.getTime());
  } catch (error) {
    // A failed cleanup only leaves extra files behind; the site must still start.
    logger.warn("web_assets.prune_failed", { error });
  }
}

export function productionStaticFiles(
  clientDirectory: string,
  archiveDirectory: string,
): ServerMiddleware {
  const current = staticMiddleware({ dir: clientDirectory });
  const archived = staticMiddleware({ dir: archiveDirectory });
  return async (request, next) => {
    const pathname = new URL(request.url).pathname;
    if (!pathname.startsWith("/assets/")) return current(request, next);
    if (request.method !== "GET" && request.method !== "HEAD") return next();
    const response = await current(request, () =>
      archived(
        request,
        () =>
          new Response("Asset not found", {
            status: 404,
            headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
          }),
      ),
    );
    if (response.ok) response.headers.set("cache-control", "public, max-age=31536000, immutable");
    return response;
  };
}
