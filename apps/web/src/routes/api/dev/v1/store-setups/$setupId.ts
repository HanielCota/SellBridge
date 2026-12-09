import { createFileRoute } from "@tanstack/react-router";
import { developerRouteHandler } from "@/features/developer-api/developer-endpoint.server";
import { getDeveloperStoreSetup } from "@/features/developer-api/endpoints/store-setups.server";

export const Route = createFileRoute("/api/dev/v1/store-setups/$setupId")({
  server: { handlers: { GET: developerRouteHandler(getDeveloperStoreSetup) } },
});
