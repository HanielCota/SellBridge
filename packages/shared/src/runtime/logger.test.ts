import { afterEach, describe, expect, it, vi } from "vitest";
import {
  addProblemLogListener,
  addStoredLogListener,
  logger,
  type ProblemLogEntry,
  setLogTraceReader,
  type StoredLogEntry,
} from "./logger.ts";

/** Same shape as drizzle-orm's DrizzleQueryError: the values are in the message and the stack. */
class FailedQuery extends Error {
  readonly query = 'insert into "orders" ("buyer_name") values ($1)';
  readonly params = ["Maria Silva, Rua das Flores 10"];
  constructor(override readonly cause: Error) {
    super('Failed query: insert into "orders"\nparams: Maria Silva, Rua das Flores 10');
  }
}

/** The line the logger writes to stderr while `log` runs. */
function stderrLine(log: () => void): string {
  const write = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
  log();
  return String(write.mock.calls.at(-1)?.[0] ?? "");
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("logger", () => {
  it("keeps the values of a failed query out of the logs, with the database error code", () => {
    const cause = Object.assign(new Error("duplicate key"), { code: "23505" });
    const line = stderrLine(() =>
      logger.error("order.save_failed", { error: new FailedQuery(cause) }),
    );
    expect(line).not.toContain("Maria Silva");
    expect(line).toContain("23505");
    expect(line).toContain("parâmetros omitidos");
  });

  it("writes the provider status, its refusal codes and the wrapped network error", () => {
    const socket = Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" });
    const fetchFailed = new TypeError("fetch failed", { cause: socket });
    const refused = Object.assign(new Error("Não foi possível publicar"), {
      name: "AppError",
      code: "EXTERNAL_PROVIDER",
      details: { status: 503, retryable: true, causes: ["item.price.invalid"] },
      cause: fetchFailed,
    });

    const line = stderrLine(() => logger.error("worker.error", { error: refused }));

    expect(JSON.parse(line).error).toMatchObject({
      code: "EXTERNAL_PROVIDER",
      details: { status: 503, retryable: true, causes: ["item.price.invalid"] },
      cause: { name: "TypeError", message: "fetch failed", cause: { code: "ECONNRESET" } },
    });
  });

  it("keeps the provider's free-text issues and a wrapped query's values out of the logs", () => {
    const refused = Object.assign(new Error("Nota recusada"), {
      details: { status: 400, issues: ["CPF 123.456.789-00 inválido"] },
      cause: new FailedQuery(Object.assign(new Error("duplicate key"), { code: "23505" })),
    });

    const line = stderrLine(() => logger.error("erp.invoice_failed", { error: refused }));

    expect(line).not.toContain("123.456.789-00");
    expect(line).not.toContain("Maria Silva");
    expect(line).toContain("23505");
  });

  it("still writes the entry when a field cannot become JSON", () => {
    const line = stderrLine(() => logger.error("job.failed", { size: 10n }));

    expect(JSON.parse(line)).toMatchObject({ level: "error", event: "job.failed" });
  });

  it("redacts personal fields by name", () => {
    const line = stderrLine(() =>
      logger.warn("profile.updated", { cpf: "123.456.789-00", phoneNumber: "11999990000" }),
    );
    expect(line).not.toContain("123.456.789-00");
    expect(line).not.toContain("11999990000");
  });

  it("redacts a payment card and its security code by field name", () => {
    const card = { number: "4111111111111111", ccv: "7319", holderName: "ANA" };

    const line = stderrLine(() =>
      logger.warn("checkout.failed", { card, creditCard: card, securityCode: "8462" }),
    );

    expect(line).not.toContain("4111111111111111");
    expect(line).not.toContain("7319");
    expect(line).not.toContain("8462");
  });

  it("masks a card number written inside an error message or any other text", () => {
    const echoed = new Error("Asaas refused card 4111 1111 1111 1111 on pay_1");

    const line = stderrLine(() =>
      logger.error("checkout.failed", { error: echoed, note: "typed 5555-5555-5555-4444" }),
    );

    expect(line).not.toMatch(/4111 ?1111 ?1111 ?1111/);
    expect(line).not.toContain("5555-5555-5555-4444");
    expect(line).toContain("pay_1");
  });

  it("keeps long numbers that are not card numbers, such as order ids", () => {
    const line = stderrLine(() => logger.warn("order.slow", { orderId: "2000012345678901" }));

    expect(line).toContain("2000012345678901");
  });

  it("tells every listener about warnings and errors, but not about info", () => {
    vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    const first: ProblemLogEntry[] = [];
    const second: ProblemLogEntry[] = [];
    const stopFirst = addProblemLogListener((entry) => first.push(entry));
    const stopSecond = addProblemLogListener((entry) => second.push(entry));

    logger.info("order.saved");
    logger.warn("order.slow");
    logger.error("order.failed");
    stopFirst();
    stopSecond();

    expect(first.map((entry) => `${entry.level}:${entry.event}`)).toEqual([
      "warn:order.slow",
      "error:order.failed",
    ]);
    expect(second).toHaveLength(2);
  });

  it("does not feed a listener the entries it logs itself", () => {
    vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    const heard: string[] = [];
    const stop = addProblemLogListener((entry) => {
      heard.push(entry.event);
      logger.error("listener.echo");
    });

    logger.error("order.failed");
    stop();

    expect(heard).toEqual(["order.failed"]);
  });

  it("hands the log history every info, warning and error line exactly as written", () => {
    const stdout = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    const stored: StoredLogEntry[] = [];
    const stop = addStoredLogListener((entry) => stored.push(entry));

    logger.debug("order.detail");
    logger.info("order.saved", { email: "ana@example.com" });
    logger.error("order.failed", { error: new FailedQuery(new Error("duplicate key")) });
    stop();

    expect(stored.map((entry) => `${entry.level}:${entry.event}`)).toEqual([
      "info:order.saved",
      "error:order.failed",
    ]);
    expect(`${stored[0]?.line}\n`).toBe(String(stdout.mock.calls.at(-1)?.[0]));
    expect(`${stored[1]?.line}\n`).toBe(String(stderr.mock.calls.at(-1)?.[0]));
    expect(stored[0]?.line).not.toContain("ana@example.com");
    expect(stored[1]?.line).not.toContain("Maria Silva");
  });

  it("does not feed the log history the entries its listener logs itself", () => {
    vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    const heard: string[] = [];
    const stop = addStoredLogListener((entry) => {
      heard.push(entry.event);
      logger.info("listener.echo");
    });

    logger.info("order.saved");
    stop();

    expect(heard).toEqual(["order.saved"]);
  });

  it("stamps each entry with the trace number the reader gives", () => {
    vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    const stored: StoredLogEntry[] = [];
    const stop = addStoredLogListener((entry) => stored.push(entry));
    setLogTraceReader(() => "0123456789abcdef");

    logger.info("order.saved");
    setLogTraceReader(() => undefined);
    logger.info("order.shipped");
    stop();

    expect(stored[0]?.traceId).toBe("0123456789abcdef");
    expect(JSON.parse(stored[0]?.line ?? "{}").traceId).toBe("0123456789abcdef");
    expect(stored[1]?.traceId).toBeNull();
    expect(stored[1]?.line).not.toContain("traceId");
  });
});
