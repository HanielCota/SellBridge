import type { AutosaveState } from "./draft-autosaver";

interface PublishReadinessInput {
  /** Whether the product exists on the server (its first autosave went through). */
  isStored: boolean;
  autosaveState: AutosaveState["kind"];
  /** Whether the form holds edits the server has not stored yet (debounce or a save in flight). */
  hasUnsavedChanges: boolean;
}

/**
 * "Publicar" waits for the server to hold what the supplier sees. During the autosave debounce
 * the state still reads "saved" from the previous save, so the pending edits are checked too:
 * otherwise a quick click published the old copy and the server refused it.
 */
export function isReadyToPublish({
  isStored,
  autosaveState,
  hasUnsavedChanges,
}: PublishReadinessInput): boolean {
  if (!isStored || hasUnsavedChanges) {
    return false;
  }

  return autosaveState === "idle" || autosaveState === "saved";
}
