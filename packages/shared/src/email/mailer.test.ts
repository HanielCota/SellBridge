import { beforeEach, describe, expect, it, vi } from "vitest";
import { AppError } from "../runtime/errors.ts";

const logs = vi.hoisted(() => ({
  info: vi.fn<(event: string, fields: Record<string, unknown>) => void>(),
  warn: vi.fn<(event: string, fields: Record<string, unknown>) => void>(),
  error: vi.fn<(event: string, fields: Record<string, unknown>) => void>(),
}));
vi.mock("../runtime/logger.ts", () => ({ logger: logs }));
import { unlimitedEmailQuota } from "./email-quota-testing.ts";
import { createMailer, rateLimitWaitMilliseconds } from "./mailer.ts";

const email = { to: "fornecedor@exemplo.com.br", subject: "Novo pedido", text: "Olá" };
const from = "SellBridge <no-reply@sellbridge.local>";
const quota = unlimitedEmailQuota;
const noWait = async () => {};

beforeEach(() => {
  logs.info.mockReset();
  logs.error.mockReset();
});

async function failure(send: Promise<void>): Promise<AppError> {
  const error: unknown = await send.then(
    () => null,
    (reason: unknown) => reason,
  );
  if (!(error instanceof AppError)) throw new Error("expected an AppError");
  return error;
}

describe("createMailer", () => {
  it("prints the e-mail to the log in development when there is no key", async () => {
    const fetcher = vi.fn<typeof fetch>();
    await createMailer({ apiKey: undefined, from, production: false, quota, fetch: fetcher })(
      email,
    );
    expect(fetcher).not.toHaveBeenCalled();
    expect(logs.info).toHaveBeenCalledWith(
      "email.development_preview",
      expect.objectContaining({ subject: "Novo pedido", body: "Olá" }),
    );
  });

  it("refuses to send in production without a key", async () => {
    const error = await failure(
      createMailer({ apiKey: undefined, from, production: true, quota })(email),
    );
    expect(error.code).toBe("CONFIGURATION");
  });

  it("posts to Resend with the key and the sender, and never logs the recipient", async () => {
    const fetcher = vi.fn<typeof fetch>(async () => new Response("{}", { status: 200 }));
    await createMailer({ apiKey: "re_test", from, production: true, quota, fetch: fetcher })(email);
    const [, init] = fetcher.mock.calls[0] ?? [];
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer re_test");
    expect(JSON.parse(typeof init?.body === "string" ? init.body : "")).toMatchObject({
      from,
      to: [email.to],
    });
    expect(JSON.stringify(logs.info.mock.calls)).not.toContain(email.to);
  });

  it("sends attachments to Resend as base64 with their file names", async () => {
    const fetcher = vi.fn<typeof fetch>(async () => new Response("{}", { status: 200 }));
    const attachment = { filename: "nfe-1234.xml", content: new TextEncoder().encode("<nfe/>") };

    await createMailer({ apiKey: "re_test", from, production: true, quota, fetch: fetcher })({
      ...email,
      attachments: [attachment],
    });

    const [, init] = fetcher.mock.calls[0] ?? [];
    expect(JSON.parse(typeof init?.body === "string" ? init.body : "")).toMatchObject({
      attachments: [{ filename: "nfe-1234.xml", content: btoa("<nfe/>") }],
    });
  });

  it.each([
    [422, false],
    [429, true],
    [503, true],
  ])("tells whether a %s answer is worth retrying", async (status, retryable) => {
    const fetcher = vi.fn<typeof fetch>(async () => new Response("{}", { status }));
    const error = await failure(
      createMailer({
        apiKey: "re_test",
        from,
        production: true,
        quota,
        fetch: fetcher,
        wait: noWait,
      })(email),
    );
    expect(error.code).toBe("EXTERNAL_PROVIDER");
    expect(error.details).toMatchObject({ retryable, status });
  });

  it("sends the e-mail after a short wait when the provider asks to slow down", async () => {
    const answers = [new Response("{}", { status: 429 }), new Response("{}", { status: 200 })];
    const fetcher = vi.fn<typeof fetch>(async () => answers.shift() ?? new Response("{}"));
    const waits: number[] = [];

    await createMailer({
      apiKey: "re_test",
      from,
      production: true,
      quota,
      fetch: fetcher,
      wait: async (milliseconds) => {
        waits.push(milliseconds);
      },
    })(email);

    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(waits).toHaveLength(1);
  });

  it("gives up after a few tries while the provider keeps asking to slow down", async () => {
    const fetcher = vi.fn<typeof fetch>(async () => new Response("{}", { status: 429 }));

    const error = await failure(
      createMailer({
        apiKey: "re_test",
        from,
        production: true,
        quota,
        fetch: fetcher,
        wait: noWait,
      })(email),
    );

    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(error.details).toMatchObject({ retryable: true, status: 429 });
  });

  it("treats an unreachable provider as worth retrying", async () => {
    const fetcher = vi.fn<typeof fetch>(async () => {
      throw new TypeError("fetch failed");
    });
    const error = await failure(
      createMailer({ apiKey: "re_test", from, production: true, quota, fetch: fetcher })(email),
    );
    expect(error.details).toMatchObject({ retryable: true, status: null });
  });
});

describe("rateLimitWaitMilliseconds", () => {
  it("follows the provider's retry-after, plus jitter", () => {
    expect(rateLimitWaitMilliseconds("2", 0)).toBe(2000);
    expect(rateLimitWaitMilliseconds("2", 1)).toBe(2500);
  });

  it("waits a second when the provider gives no usable retry-after", () => {
    expect(rateLimitWaitMilliseconds(null, 0)).toBe(1000);
    expect(rateLimitWaitMilliseconds("soon", 0)).toBe(1000);
    expect(rateLimitWaitMilliseconds("-3", 0)).toBe(1000);
  });

  it("never waits more than five seconds", () => {
    expect(rateLimitWaitMilliseconds("60", 0)).toBe(5000);
  });
});
