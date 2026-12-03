import { EventEmitter } from "node:events";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { downloadPublicFile } from "./image-download.ts";

const httpsGet = vi.hoisted(() =>
  vi.fn<(url: URL, options: unknown, respond: unknown) => EventEmitter>(),
);
vi.mock("node:https", () => ({ get: httpsGet }));

beforeEach(() => {
  httpsGet.mockReset();
  httpsGet.mockImplementation(() => new EventEmitter());
});

describe("downloadPublicFile", () => {
  it("sends a User-Agent, since hosts like Wikimedia refuse a request without one", () => {
    const download = downloadPublicFile(
      async () => ["93.184.216.34"],
      1_000,
      () => new Error("too large"),
    );

    void download(new URL("https://upload.wikimedia.org/foto.jpg"));

    expect(httpsGet.mock.calls[0]?.[1]).toMatchObject({
      headers: { "user-agent": expect.stringMatching(/^SellBridge\//) },
    });
  });
});
