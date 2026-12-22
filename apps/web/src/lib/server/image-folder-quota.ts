import { validationError } from "@sellbridge/shared/errors";
import { logger } from "@sellbridge/shared/logger";
import type { FileStorage, StoredFile } from "./storage";
import { assertUploadDiskHasRoom } from "./upload-disk";

/** A photo is sent before what uses it is saved; one nothing uses a day later was dropped. */
const UNLINKED_GRACE_MILLISECONDS = 24 * 60 * 60 * 1000;
const DELETE_BATCH_SIZE = 50;
export const DISK_FULL_MESSAGE =
  "O envio de fotos está pausado no momento. Fale com o suporte para continuar.";

export interface ImageFolderDependencies {
  readonly storage: Pick<FileStorage, "list" | "delete" | "space">;
  /** File names in the folder that something still links to. */
  readonly linkedFileNames: () => Promise<ReadonlySet<string>>;
  readonly now: () => Date;
}

export interface ImageFolderSpace {
  readonly folder: string;
  readonly incomingBytes: number;
  readonly maxBytes: number;
  readonly maxFiles: number;
  /** Shown when the folder is still full after the unused photos are gone. */
  readonly fullMessage: string;
}

/** "https://…/imagens/<owner>/<file>.png?v=1" → "<file>.png". */
export function fileNameOfLink(link: string): string {
  const path = link.split(/[?#]/)[0] ?? "";
  return path.split("/").at(-1) ?? "";
}

function fitsAnother(files: readonly StoredFile[], space: ImageFolderSpace): boolean {
  const usedBytes = files.reduce((total, file) => total + file.bytes, 0);
  return files.length < space.maxFiles && usedBytes + space.incomingBytes <= space.maxBytes;
}

async function deleteAll(
  storage: ImageFolderDependencies["storage"],
  files: readonly StoredFile[],
) {
  for (let start = 0; start < files.length; start += DELETE_BATCH_SIZE) {
    const batch = files.slice(start, start + DELETE_BATCH_SIZE);
    await Promise.all(batch.map(async (file) => storage.delete(file.key)));
  }
}

/**
 * Makes sure one more photo fits the shared disk and its folder. When the folder is full, the
 * photos nothing uses that are over a day old are deleted first.
 *
 * @throws {AppError} VALIDATION when the disk is almost full, or the folder is still full after
 * that.
 */
export async function makeRoomInImageFolder(
  dependencies: ImageFolderDependencies,
  space: ImageFolderSpace,
): Promise<void> {
  await assertUploadDiskHasRoom(dependencies.storage, space.incomingBytes, DISK_FULL_MESSAGE);
  const files = await dependencies.storage.list(space.folder);
  if (fitsAnother(files, space)) {
    return;
  }

  const linked = await dependencies.linkedFileNames();
  const cutoff = dependencies.now().getTime() - UNLINKED_GRACE_MILLISECONDS;
  const isKept = (file: StoredFile) =>
    linked.has(fileNameOfLink(file.key)) || file.modifiedAt.getTime() >= cutoff;
  const kept = files.filter((file) => isKept(file));
  const stale = files.filter((file) => !isKept(file));
  await deleteAll(dependencies.storage, stale);
  logger.info("uploads.unlinked_images_removed", { folder: space.folder, files: stale.length });
  if (fitsAnother(kept, space)) {
    return;
  }

  logger.warn("uploads.image_space_full", { folder: space.folder, files: kept.length });
  throw validationError(space.fullMessage);
}
