import { createFileRoute } from "@tanstack/react-router";
import { developerRouteHandler } from "@/features/developer-api/developer-endpoint.server";
import { listDeveloperSupplierProductChoices } from "@/features/developer-api/endpoints/suppliers.server";

export const Route = createFileRoute("/api/dev/v1/suppliers/$supplierId/choices")({
  server: { handlers: { GET: developerRouteHandler(listDeveloperSupplierProductChoices) } },
});
