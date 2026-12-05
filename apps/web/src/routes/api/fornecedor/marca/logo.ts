import { createFileRoute } from "@tanstack/react-router";
import {
  handleDeleteBrandLogo,
  handleUploadBrandLogo,
} from "@/features/supplier-panel/brand/brand-logo.server";

export const Route = createFileRoute("/api/fornecedor/marca/logo")({
  server: {
    handlers: {
      POST: async ({ request }) => handleUploadBrandLogo(request),
      DELETE: async ({ request }) => handleDeleteBrandLogo(request),
    },
  },
});
