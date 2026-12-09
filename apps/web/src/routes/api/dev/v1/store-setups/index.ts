import { createFileRoute } from "@tanstack/react-router";
import { developerPostRouteHandler } from "@/features/developer-api/developer-endpoint.server";
import { createDeveloperStoreSetup } from "@/features/developer-api/endpoints/store-setups.server";

export const Route = createFileRoute("/api/dev/v1/store-setups/")({
  server: { handlers: { POST: developerPostRouteHandler(createDeveloperStoreSetup) } },
});
