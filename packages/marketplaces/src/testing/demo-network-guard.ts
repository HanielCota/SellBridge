import http from "node:http";
import https from "node:https";
import { syncBuiltinESMExports } from "node:module";
import { logger } from "@sellbridge/shared/logger";

/** Raised when the local demo tries to reach anything outside this machine. */
export class DemoNetworkRefusedError extends Error {
  constructor(host: string) {
    super(`The local demo refuses outbound calls outside this machine (host: ${host})`);
    this.name = "DemoNetworkRefusedError";
  }
}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);
const DEFAULT_REQUEST_HOST = "localhost";

/** Only this machine is reachable in the demo (Loja Pronta, Postgres, Redis). */
export function isDemoAllowedHost(hostname: string): boolean {
  const host = hostname.trim().toLowerCase();
  return LOCAL_HOSTS.has(host) || host.endsWith(".localhost");
}

function hostOfFetchInput(input: unknown): string {
  if (input instanceof URL) {
    return input.hostname;
  }
  if (input instanceof Request) {
    return new URL(input.url).hostname;
  }
  return new URL(String(input)).hostname;
}

function hostWithoutPort(host: string): string {
  if (host.startsWith("[")) {
    return host.slice(0, host.indexOf("]") + 1);
  }
  return host.split(":")[0] ?? host;
}

function hostOfRequestArguments(args: readonly unknown[]): string {
  const [first] = args;
  if (typeof first === "string") {
    return new URL(first).hostname;
  }
  if (first instanceof URL) {
    return first.hostname;
  }
  if (typeof first !== "object" || first === null) {
    return DEFAULT_REQUEST_HOST;
  }
  const hostname: unknown = Reflect.get(first, "hostname");
  if (typeof hostname === "string" && hostname !== "") {
    return hostname;
  }
  const host: unknown = Reflect.get(first, "host");
  if (typeof host === "string" && host !== "") {
    return hostWithoutPort(host);
  }
  return DEFAULT_REQUEST_HOST;
}

function refuse(host: string): DemoNetworkRefusedError {
  logger.warn("demo.outbound_call_refused", { host });
  return new DemoNetworkRefusedError(host);
}

function guardModuleFunction(target: object, name: string): () => void {
  const original: unknown = Reflect.get(target, name);
  if (typeof original !== "function") {
    throw new Error(`Cannot guard ${name}: not a function`);
  }
  Reflect.set(target, name, function guardedRequest(this: unknown, ...args: unknown[]) {
    const host = hostOfRequestArguments(args);
    if (!isDemoAllowedHost(host)) {
      throw refuse(host);
    }
    return Reflect.apply(original, this, args);
  });
  return () => Reflect.set(target, name, original);
}

/**
 * Makes the local demo unable to reach the internet: `fetch`, `http` and `https` refuse every
 * host but this machine. Marketplaces, payment, ERP, AI and e-mail calls all fail locally.
 *
 * @returns A function that restores the original network functions (for tests).
 */
export function installDemoNetworkGuard(): () => void {
  const originalFetch = globalThis.fetch;
  const guardedFetch: typeof fetch = async (input, init) => {
    const host = hostOfFetchInput(input);
    if (!isDemoAllowedHost(host)) {
      throw refuse(host);
    }
    return originalFetch(input, init);
  };
  globalThis.fetch = guardedFetch;
  const restores = [
    guardModuleFunction(http, "request"),
    guardModuleFunction(http, "get"),
    guardModuleFunction(https, "request"),
    guardModuleFunction(https, "get"),
  ];
  syncBuiltinESMExports();
  return () => {
    globalThis.fetch = originalFetch;
    for (const restore of restores) {
      restore();
    }
    syncBuiltinESMExports();
  };
}
