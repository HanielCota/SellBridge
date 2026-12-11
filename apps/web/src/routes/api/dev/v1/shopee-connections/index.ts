import { createFileRoute } from "@tanstack/react-router";
import { developerPostRouteHandler } from "@/features/developer-api/developer-endpoint.server";
import { createDeveloperShopeeConnection } from "@/features/developer-api/endpoints/shopee-connections.server";

export const Route = createFileRoute("/api/dev/v1/shopee-connections/")({
  server: { handlers: { POST: developerPostRouteHandler(createDeveloperShopeeConnection) } },
});
