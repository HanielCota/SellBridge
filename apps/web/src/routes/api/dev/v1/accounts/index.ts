import { createFileRoute } from "@tanstack/react-router";
import { developerPostRouteHandler } from "@/features/developer-api/developer-endpoint.server";
import { createDeveloperPartnerAccount } from "@/features/developer-api/endpoints/accounts.server";

export const Route = createFileRoute("/api/dev/v1/accounts/")({
  server: { handlers: { POST: developerPostRouteHandler(createDeveloperPartnerAccount) } },
});
