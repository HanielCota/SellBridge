import { createFileRoute } from "@tanstack/react-router";
import { handleUploadOwnCover } from "@/features/own-cover/own-cover.server";

export const Route = createFileRoute("/api/publicacao/foto-propria/")({
  server: {
    handlers: {
      POST: async ({ request }) => handleUploadOwnCover(request),
    },
  },
});
