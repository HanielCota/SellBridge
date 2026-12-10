import { setFirstPassword } from "@sellbridge/database/repositories";
import { resetPasswordSchema } from "@sellbridge/shared/schemas";
import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";
import { auth } from "@/lib/server/auth";
import { database } from "@/lib/server/database";
import { environment } from "@/lib/server/environment";
import { isLeakedPasswordCheckOn, isPasswordLeaked } from "@/lib/server/leaked-password";
import { signedInMiddleware } from "@/lib/server/middleware";
import { requireLiveSession } from "@/lib/server/tenant-session";
import { createOwnPassword } from "./first-password.server";

const isLeakedCheckOn = isLeakedPasswordCheckOn(
  environment.LEAKED_PASSWORD_CHECK,
  environment.NODE_ENV,
);

/** The first page a Loja Pronta student sees here: she trades the provisional password for hers. */
export const createOwnPasswordFn = createServerFn({ method: "POST" })
  .middleware([signedInMiddleware])
  .validator(resetPasswordSchema)
  .handler(async ({ data }): Promise<void> => {
    const session = await requireLiveSession(getRequestHeaders());
    const context = await auth.$context;
    await createOwnPassword(
      {
        userId: session.user.id,
        sessionId: session.session.id,
        impersonatedBy: session.session.impersonatedBy ?? null,
        password: data.password,
      },
      {
        sharedPassword: environment.LOJA_PRONTA_STUDENT_DEFAULT_PASSWORD,
        isLeaked: async (password) => isLeakedCheckOn && isPasswordLeaked(password, fetch),
        hash: async (password) => context.password.hash(password),
        setFirstPassword: async (change) => setFirstPassword(database, change),
      },
    );
  });
