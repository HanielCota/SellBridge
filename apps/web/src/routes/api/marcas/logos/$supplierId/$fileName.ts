import { createFileRoute } from "@tanstack/react-router";
import { handleGetBrandLogo } from "@/features/supplier-panel/brand/brand-logo.server";

export const Route = createFileRoute("/api/marcas/logos/$supplierId/$fileName")({
  server: {
    handlers: {
      GET: async ({ params }) => handleGetBrandLogo(params),
    },
  },
});
