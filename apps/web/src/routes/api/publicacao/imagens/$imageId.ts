import { findListingAiImage } from "@sellbridge/database/repositories";
import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { database } from "@/lib/server/database";
import { handleApi, jsonResponse } from "@/lib/server/http";

const imageIdSchema = z.uuid();
const imageMimeTypes = new Set(["image/jpeg", "image/png", "image/webp"]);

export const Route = createFileRoute("/api/publicacao/imagens/$imageId")({
  server: {
    handlers: {
      GET: ({ params }) =>
        handleApi("listing_ai.image", async () => {
          const id = imageIdSchema.safeParse(params.imageId);

          if (!id.success) {
            return jsonResponse(404, { error: "Imagem não encontrada" });
          }

          const image = await findListingAiImage(database, id.data);

          if (!image?.image || !image.mimeType || !imageMimeTypes.has(image.mimeType)) {
            return jsonResponse(404, { error: "Imagem não encontrada" });
          }

          return new Response(Uint8Array.from(image.image), {
            headers: {
              "content-type": image.mimeType,
              "cache-control": "public, max-age=31536000, immutable",
              "x-content-type-options": "nosniff",
            },
          });
        }),
    },
  },
});
