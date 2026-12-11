import { createServer, type Server } from "node:http";
import { get as httpsGet } from "node:https";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  DemoNetworkRefusedError,
  installDemoNetworkGuard,
  isDemoAllowedHost,
} from "./demo-network-guard.ts";

let server: Server;
let localUrl = "";
let restore: () => void = () => {};

beforeAll(async () => {
  server = createServer((_request, response) => response.end("ok"));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address !== null ? address.port : 0;
  localUrl = `http://127.0.0.1:${port}/`;
  restore = installDemoNetworkGuard();
});

afterAll(async () => {
  restore();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe("isDemoAllowedHost", () => {
  it("allows only this machine", () => {
    expect(isDemoAllowedHost("localhost")).toBe(true);
    expect(isDemoAllowedHost("127.0.0.1")).toBe(true);
    expect(isDemoAllowedHost("[::1]")).toBe(true);
    expect(isDemoAllowedHost("app.localhost")).toBe(true);
    expect(isDemoAllowedHost("api.mercadolibre.com")).toBe(false);
    expect(isDemoAllowedHost("localhost.example.com")).toBe(false);
    expect(isDemoAllowedHost("10.0.0.5")).toBe(false);
  });
});

describe("installDemoNetworkGuard", () => {
  it("refuses fetch to a marketplace before any connection", async () => {
    await expect(fetch("https://api.mercadolibre.com/users/me")).rejects.toBeInstanceOf(
      DemoNetworkRefusedError,
    );
  });

  it("refuses a Request object to another host", async () => {
    await expect(fetch(new Request("https://api.asaas.com/v3/payments"))).rejects.toBeInstanceOf(
      DemoNetworkRefusedError,
    );
  });

  it("refuses node https requests to another host", () => {
    expect(() => httpsGet("https://partner.shopeemobile.com/api/v2/shop")).toThrow(
      DemoNetworkRefusedError,
    );
  });

  it("refuses node https requests given as options", () => {
    expect(() => httpsGet({ host: "openapi.tiktokglobalshop.com:443", path: "/" })).toThrow(
      DemoNetworkRefusedError,
    );
  });

  it("still reaches this machine", async () => {
    const response = await fetch(localUrl);

    expect(await response.text()).toBe("ok");
  });
});
