import { createFileRoute } from "@tanstack/react-router";
import { developerPostRouteHandler } from "@/features/developer-api/developer-endpoint.server";
import { recordDeveloperPartnerConsents } from "@/features/developer-api/endpoints/accounts.server";

export const Route = createFileRoute("/api/dev/v1/accounts/$subject/consents")({
  server: { handlers: { POST: developerPostRouteHandler(recordDeveloperPartnerConsents) } },
});
