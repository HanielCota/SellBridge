import { createFileRoute } from "@tanstack/react-router";
import { handleGetOwnCover } from "@/features/own-cover/own-cover.server";

export const Route = createFileRoute("/api/publicacao/foto-propria/$tenantId/$fileName")({
  server: {
    handlers: {
      GET: ({ params }) => handleGetOwnCover(params),
    },
  },
});
