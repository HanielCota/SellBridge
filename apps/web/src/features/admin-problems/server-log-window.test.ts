import { describe, expect, it } from "vitest";
import { serverLogMomentWindow, serverLogWindow } from "./server-log-window";

const NOW = new Date("2026-12-02T12:00:00.000Z");

describe("serverLogWindow", () => {
  it("reads the chosen period back from now", () => {
    expect(serverLogWindow({ period: "1h" }, NOW)).toEqual({
      since: new Date("2026-12-02T11:00:00.000Z"),
    });
  });

  it("uses the exact window of a link over the period", () => {
    const window = serverLogWindow(
      { period: "24h", from: "2026-12-01T10:00:00.000Z", until: "2026-12-01T10:10:00.000Z" },
      NOW,
    );

    expect(window).toEqual({
      since: new Date("2026-12-01T10:00:00.000Z"),
      until: new Date("2026-12-01T10:10:00.000Z"),
    });
  });
});

describe("serverLogMomentWindow", () => {
  it("opens five minutes before and after the moment", () => {
    expect(serverLogMomentWindow(NOW)).toEqual({
      from: "2026-12-02T11:55:00.000Z",
      until: "2026-12-02T12:05:00.000Z",
    });
  });
});
