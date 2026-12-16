import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { appOriginFor } from "@/lib/server/app-origin";
import { z } from "zod";
import { staffMiddleware } from "@/lib/server/middleware";
import { createMcpKeyInputSchema, mcpConnectorUrl } from "./mcp-keys";
import { issueMcpKey, listTeamMcpKeys, revokeTeamMcpKey } from "./mcp-keys.server";

/**
 * Claude keys are for the people who read the problems, so only roles with `audit.view`. The
 * connector address follows the host the admin is on, so it is right on every domain.
 */
export const getMcpKeys = createServerFn({ method: "GET" })
  .middleware([staffMiddleware("audit.view")])
  .handler(async () => ({
    keys: await listTeamMcpKeys(new Date()),
    connectorUrl: mcpConnectorUrl(appOriginFor(getRequest().url)),
  }));

export const createMcpKeyFn = createServerFn({ method: "POST" })
  .middleware([staffMiddleware("audit.view")])
  .validator(createMcpKeyInputSchema)
  .handler(async ({ context, data }) =>
    issueMcpKey({ userId: context.userId, request: data, now: new Date() }),
  );

export const revokeMcpKeyFn = createServerFn({ method: "POST" })
  .middleware([staffMiddleware("audit.view")])
  .validator(z.object({ adminMcpKeyId: z.uuid() }))
  .handler(async ({ context, data }) => {
    await revokeTeamMcpKey({
      userId: context.userId,
      adminMcpKeyId: data.adminMcpKeyId,
      now: new Date(),
    });
    return { ok: true };
  });
