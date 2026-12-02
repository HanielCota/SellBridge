import { describe, expect, it } from "vitest";
import { decodeServerLogCursor, encodeServerLogCursor } from "./server-log-cursor";

describe("server log cursor", () => {
  it("reads back the cursor it wrote", () => {
    const cursor = { loggedAt: new Date("2026-12-02T10:00:00.123Z"), id: 4521 };

    expect(decodeServerLogCursor(encodeServerLogCursor(cursor) ?? undefined)).toEqual(cursor);
  });

  it("has no cursor on the last page", () => {
    expect(encodeServerLogCursor(null)).toBeNull();
    expect(decodeServerLogCursor(undefined)).toBeUndefined();
  });

  it("refuses a cursor that is not a date and an id", () => {
    expect(() => decodeServerLogCursor("ontem_12")).toThrow(RangeError);
    expect(() => decodeServerLogCursor("2026-12-02T10:00:00.000Z_abc")).toThrow(RangeError);
  });
});
