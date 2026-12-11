import { createFileRoute } from "@tanstack/react-router";
import { developerPostRouteHandler } from "@/features/developer-api/developer-endpoint.server";
import {
  deleteDeveloperWebhookEndpoint,
  saveDeveloperWebhookEndpoint,
} from "@/features/developer-api/endpoints/webhook-endpoint.server";

export const Route = createFileRoute("/api/dev/v1/webhook-endpoint")({
  server: {
    handlers: {
      PUT: developerPostRouteHandler(saveDeveloperWebhookEndpoint),
      DELETE: developerPostRouteHandler(deleteDeveloperWebhookEndpoint),
    },
  },
});
