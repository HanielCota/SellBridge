import { findListingAiDraftImage } from "@sellbridge/database/repositories";
import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { database } from "@/lib/server/database";
import { handleApi, jsonResponse } from "@/lib/server/http";

const draftIdSchema = z.uuid();
const imageMimeTypes = new Set(["image/jpeg", "image/png", "image/webp"]);

// Public on purpose: marketplaces download the photo from here when publishing. The id is a
// random UUID, the same rule as the older AI photos under /api/publicacao/imagens.
export const Route = createFileRoute("/api/publicacao/fotos-ia/$draftId")({
  server: {
    handlers: {
      GET: ({ params }) =>
        handleApi("listing_ai.draft_image", async () => {
          const id = draftIdSchema.safeParse(params.draftId);

          if (!id.success) {
            return jsonResponse(404, { error: "Foto não encontrada" });
          }

          const photo = await findListingAiDraftImage(database, id.data);

          if (
            photo?.image === null ||
            photo?.image === undefined ||
            photo.mimeType === null ||
            !imageMimeTypes.has(photo.mimeType)
          ) {
            return jsonResponse(404, { error: "Foto não encontrada" });
          }

          return new Response(Uint8Array.from(photo.image), {
            headers: {
              "content-type": photo.mimeType,
              "cache-control": "public, max-age=31536000, immutable",
              "x-content-type-options": "nosniff",
            },
          });
        }),
    },
  },
});
