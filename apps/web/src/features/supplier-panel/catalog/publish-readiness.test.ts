import { describe, expect, it } from "vitest";
import { isReadyToPublish } from "./publish-readiness";

describe("isReadyToPublish", () => {
  it("allows publishing once the server holds every edit", () => {
    expect(
      isReadyToPublish({ isStored: true, autosaveState: "saved", hasUnsavedChanges: false }),
    ).toBe(true);
  });

  it("keeps Publicar off while a change waits for its autosave, though the last save shows Salvo", () => {
    expect(
      isReadyToPublish({ isStored: true, autosaveState: "saved", hasUnsavedChanges: true }),
    ).toBe(false);
  });

  it("keeps Publicar off while a save is in flight or failed", () => {
    for (const autosaveState of ["saving", "error", "invalid", "conflict"] as const) {
      expect(isReadyToPublish({ isStored: true, autosaveState, hasUnsavedChanges: false })).toBe(
        false,
      );
    }
  });

  it("keeps Publicar off for a product the server has not stored yet", () => {
    expect(
      isReadyToPublish({ isStored: false, autosaveState: "idle", hasUnsavedChanges: false }),
    ).toBe(false);
  });
});
