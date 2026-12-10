import { createFileRoute } from "@tanstack/react-router";
import { developerRouteHandler } from "@/features/developer-api/developer-endpoint.server";
import { getDeveloperPartnerAccount } from "@/features/developer-api/endpoints/accounts.server";

export const Route = createFileRoute("/api/dev/v1/accounts/$subject/")({
  server: { handlers: { GET: developerRouteHandler(getDeveloperPartnerAccount) } },
});
