import { createHash, randomBytes, randomUUID } from "node:crypto";
import {
  createDeveloperApiKey,
  discardNewStudentAccount,
  findLojaProntaLogin,
} from "@sellbridge/database/repositories";
import { account, session } from "@sellbridge/database/schema";
import { createTestUsers } from "@sellbridge/database/testing";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { database } from "@/lib/server/database";
import { linkPartnerAccount } from "@/features/partner-accounts/link-partner-account.server";

vi.mock("@/lib/server/database", () => import("@/testing/real-database"));

const appUrl = "http://localhost:3000";
const partnerUrl = "http://127.0.0.1:3100";
const authPath = `${appUrl}/api/auth`;

async function provisionStudent(student: {
  email: string;
  subject: string;
  keyId: string;
  partnerId: string;
}) {
  const { partnerAccountSteps } =
    await import("@/features/partner-accounts/partner-account-steps.server");
  return linkPartnerAccount(
    {
      subject: student.subject,
      email: student.email,
      name: "Maria Silva",
      cpf: null,
      developerApiKeyId: student.keyId,
    },
    partnerAccountSteps({ createdByUserId: student.partnerId }),
  );
}

function requestCookie(response: Response): string {
  return response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(";", 1)[0])
    .join("; ");
}

// A cold import of auth plus three parallel real-database provisions runs past the default
// 5 s when the whole suite shares the machine.
describe("student entry from Loja Pronta", { timeout: 30_000 }, () => {
  afterEach(async () => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    await database.$client.end();
    await globalThis.sellbridgePartnerAccountLockDatabase?.$client.end();
  });

  it("provisions no password and opens a session through the authenticated bridge", async () => {
    vi.stubEnv("APP_URL", appUrl);
    vi.stubEnv("BETTER_AUTH_URL", appUrl);
    vi.stubEnv("BETTER_AUTH_SECRET", randomBytes(32).toString("hex"));
    vi.stubEnv("TOKEN_ENCRYPTION_KEY", randomBytes(32).toString("base64"));
    vi.stubEnv("SELLBRIDGE_BRIDGE_SECRET", randomBytes(32).toString("hex"));
    vi.stubEnv("LOJA_PRONTA_BRIDGE_ORIGIN", partnerUrl);
    const { auth } = await import("@/lib/server/auth");
    const partner = await createTestUsers(database, 1);
    const [partnerId] = partner.ids;
    if (partnerId === undefined) throw new Error("Missing test partner");
    const subject = randomUUID();
    const email = `student-${subject}@example.test`;
    try {
      const key = await createDeveloperApiKey(database, {
        name: "Loja Pronta",
        prefix: `sb_dev_${subject.slice(0, 8)}`,
        secretHash: randomUUID(),
        scopes: ["accounts:link"],
        createdByUserId: partnerId,
        expiresAt: new Date(Date.now() + 60_000),
      });
      const purchase = { email, subject, keyId: key.id, partnerId };
      const [first, second, third] = await Promise.all([
        provisionStudent(purchase),
        provisionStudent(purchase),
        provisionStudent(purchase),
      ]);
      expect(first).toMatchObject({ outcome: "created", ownerConfirmed: true });
      expect([second, third]).toEqual([first, first]);
      const linked = await findLojaProntaLogin(database, subject);
      if (linked === null) throw new Error("The student's workspace was not linked");
      expect(
        await database.select().from(account).where(eq(account.userId, linked.userId)),
      ).toEqual([]);

      const start = await auth.handler(new Request(`${authPath}/loja-pronta/start`));
      expect(start.status).toBe(302);
      const authorize = new URL(start.headers.get("location") ?? "");
      expect(authorize.origin).toBe(partnerUrl);
      const code = randomBytes(32).toString("base64url");
      vi.stubGlobal("fetch", async (url: URL, options: RequestInit) => {
        expect(url.href).toBe(`${partnerUrl}/api/sellbridge/benefit`);
        const exchange = await new Request(url, options).json();
        expect(exchange).toMatchObject({ kind: "exchange", code });
        expect(createHash("sha256").update(exchange.verifier).digest("base64url")).toBe(
          authorize.searchParams.get("challenge"),
        );
        return Response.json({
          subject,
          email,
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
        });
      });
      const query = new URLSearchParams({ code, state: authorize.searchParams.get("state") ?? "" });
      const callback = await auth.handler(
        new Request(`${authPath}/loja-pronta/callback?${query}`, {
          headers: { cookie: requestCookie(start) },
        }),
      );
      expect(callback.status).toBe(302);
      expect(callback.headers.get("location")).toBe(`/dashboard?perfil=${linked.slug}`);
      const sessionResponse = await auth.handler(
        new Request(`${authPath}/get-session`, { headers: { cookie: requestCookie(callback) } }),
      );
      expect(sessionResponse.status).toBe(200);
      expect(await sessionResponse.json()).toMatchObject({ user: { id: linked.userId } });
      expect(
        await database
          .select({ bridge: session.openedByPartnerBridge })
          .from(session)
          .where(eq(session.userId, linked.userId)),
      ).toEqual([{ bridge: true }]);
    } finally {
      const linked = await findLojaProntaLogin(database, subject);
      if (linked !== null) {
        await discardNewStudentAccount(database, linked.userId);
      }
      await partner.cleanup();
    }
  });
});
