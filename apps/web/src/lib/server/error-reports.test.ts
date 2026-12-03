import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { log, info, alert } = vi.hoisted(() => ({
  log: vi.fn<(event: string, fields: Record<string, unknown>) => void>(),
  info: vi.fn<(event: string, fields: Record<string, unknown>) => void>(),
  alert: vi.fn<(event: string, fields: Record<string, unknown>) => void>(),
}));
vi.mock("@sellbridge/shared/logger", () => ({ logger: { warn: log, info, error: alert } }));
const report = {
  id: "7a43cf86-6686-4b2b-a681-a51993ced5c0",
  occurredAt: "2026-10-12T22:00:00.000Z",
  route: "/_app/pedidos/$orderId",
  buildId: "build-abc",
  name: "TypeError",
  message: "Cannot read properties of undefined",
  frames: ["/assets/page-abc.js:15:9"],
};

function request(body: unknown = report, origin = "https://app.example", ip = "203.0.113.7") {
  return new Request("http://internal/api/diagnostics/errors", {
    method: "POST",
    headers: { origin, "content-type": "application/json", "x-forwarded-for": ip },
    body: JSON.stringify(body),
  });
}
beforeEach(() => {
  vi.resetModules();
  vi.stubEnv("APP_URL", "https://app.example");
  log.mockClear();
  info.mockClear();
  alert.mockClear();
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe("diagnostic receiver", () => {
  // Regression: APP_URL was read raw, so a malformed value made `new URL` throw and the receiver
  // answered 500 — and it exists to report exactly that kind of broken configuration.
  it("falls back to BETTER_AUTH_URL when APP_URL is malformed", async () => {
    vi.stubEnv("APP_URL", "not a url");
    vi.stubEnv("BETTER_AUTH_URL", "https://app.example");
    const { handleErrorReport } = await import("./error-reports");
    expect((await handleErrorReport(request())).status).toBe(204);
  });

  it("logs an accepted report with its reference and browser/server builds", async () => {
    const { handleErrorReport } = await import("./error-reports");
    const response = await handleErrorReport(
      request({ ...report, message: "Failure for alice@example.com token=secret" }),
    );
    expect(response.status).toBe(204);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(log).toHaveBeenCalledWith(
      "web.route_error",
      expect.objectContaining({
        id: report.id,
        route: report.route,
        source: "browser",
        serverBuildId: expect.any(String),
      }),
    );
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/alice@example.com|secret/);
  });

  // Regression (security audit, 31/10/2026): anyone could post a report, and its text went to the
  // team's alert channel (mentions and phone numbers included) as an error-level log.
  it("keeps report text out of the alert channel and alerts only on a burst", async () => {
    const { handleErrorReport } = await import("./error-reports");
    const forged = { ...report, message: "@everyone ligue 0800 000 0000" };

    for (let index = 0; index < 19; index += 1) {
      await handleErrorReport(request(forged, "https://app.example", `198.51.100.${index}`));
    }
    expect(alert).not.toHaveBeenCalled();
    await handleErrorReport(request(forged, "https://app.example", "198.51.100.99"));

    expect(alert).toHaveBeenCalledTimes(1);
    expect(alert).toHaveBeenCalledWith("web.browser_error_burst", {
      reports: 20,
      windowMinutes: 5,
    });
  });

  it("logs a page that loaded late as information, outside the error count", async () => {
    const { handleErrorReport } = await import("./error-reports");
    const late = { ...report, name: "HydrationLateError", message: "Page became interactive" };

    for (let index = 0; index < 25; index += 1) {
      await handleErrorReport(request(late, "https://app.example", `198.51.100.${index}`));
    }

    expect(info).toHaveBeenCalledWith(
      "web.hydration_late",
      expect.objectContaining({ id: report.id }),
    );
    expect(log).not.toHaveBeenCalled();
    expect(alert).not.toHaveBeenCalled();
  });

  it("rejects cross-origin, non-JSON, invalid and oversized reports without logging", async () => {
    const { handleErrorReport } = await import("./error-reports");
    expect((await handleErrorReport(request(report, "https://other.example"))).status).toBe(403);
    const wrongType = request();
    wrongType.headers.set("content-type", "text/plain");
    expect((await handleErrorReport(wrongType)).status).toBe(415);
    expect((await handleErrorReport(request({ ...report, cookies: "secret" }))).status).toBe(400);
    expect(
      (await handleErrorReport(request({ ...report, route: "/pedidos?token=secret" }))).status,
    ).toBe(400);
    expect(
      (await handleErrorReport(request({ ...report, message: "x".repeat(9000) }))).status,
    ).toBe(413);
    expect(log).not.toHaveBeenCalled();
  });

  it("bounds each client even without auth or a database", async () => {
    const { handleErrorReport } = await import("./error-reports");
    for (let index = 0; index < 30; index += 1) {
      expect((await handleErrorReport(request())).status).toBe(204);
    }
    expect((await handleErrorReport(request())).status).toBe(429);
    expect(log).toHaveBeenCalledTimes(30);
  });

  // Regression: the receiver reads the client address with the same rule as the login limit.
  it("keeps one budget for a client that pads the forwarded header", async () => {
    const { handleErrorReport } = await import("./error-reports");
    const statuses: number[] = [];

    for (let index = 0; index < 31; index += 1) {
      const padded = `10.0.0.${index}, 203.0.113.7`;
      statuses.push(
        (await handleErrorReport(request(report, "https://app.example", padded))).status,
      );
    }

    expect(statuses.at(-1)).toBe(429);
  });

  it("keeps listening to other clients when one spends its budget", async () => {
    const { handleErrorReport } = await import("./error-reports");
    for (let index = 0; index < 61; index += 1) {
      await handleErrorReport(request(report, "https://app.example", "198.51.100.1"));
    }
    const other = await handleErrorReport(request(report, "https://app.example", "198.51.100.2"));
    expect(other.status).toBe(204);
  });

  it("still caps the total, whatever the addresses claim", async () => {
    const { handleErrorReport } = await import("./error-reports");
    const statuses: number[] = [];
    for (let index = 0; index < 601; index += 1) {
      const ip = `198.51.100.${index % 250}`;
      statuses.push((await handleErrorReport(request(report, "https://app.example", ip))).status);
    }
    expect(statuses.filter((status) => status === 204)).toHaveLength(600);
    expect(statuses.at(-1)).toBe(429);
  });
});
