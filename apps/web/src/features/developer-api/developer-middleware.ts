import { requireDeveloperSession } from "./developer-session.server";
import { createMiddleware } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";
import { userFacingErrors } from "@/lib/server/middleware";

/** Requires an account listed in `DEVELOPER_EMAILS`; anyone else gets "not found". */
export const developerMiddleware = createMiddleware({ type: "function" })
  .middleware([userFacingErrors])
  .server(async ({ next }) => {
    const context = await requireDeveloperSession(getRequestHeaders());
    return next({ context });
  });
