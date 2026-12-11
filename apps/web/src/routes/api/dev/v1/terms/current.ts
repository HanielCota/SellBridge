import { createFileRoute } from "@tanstack/react-router";
import { developerRouteHandler } from "@/features/developer-api/developer-endpoint.server";
import { getDeveloperCurrentTerms } from "@/features/developer-api/endpoints/terms.server";

export const Route = createFileRoute("/api/dev/v1/terms/current")({
  server: { handlers: { GET: developerRouteHandler(getDeveloperCurrentTerms) } },
});
