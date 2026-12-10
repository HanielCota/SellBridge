import { createFileRoute } from "@tanstack/react-router";
import { handleOAuthCallback } from "@/features/stores/oauth.server";
import {
  completePartnerShopeeConnection,
  findPartnerConnectionForCallback,
} from "@/features/partner-webhooks/shopee-connection.server";

export const Route = createFileRoute("/api/oauth/$marketplace/callback")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        // A Loja Pronta connection has no SellBridge session: its state alone binds the shop.
        if (params.marketplace === "shopee") {
          const partner = await findPartnerConnectionForCallback(request);
          if (partner !== null) {
            return completePartnerShopeeConnection(request, partner);
          }
        }
        return handleOAuthCallback(request, params.marketplace);
      },
    },
  },
});
