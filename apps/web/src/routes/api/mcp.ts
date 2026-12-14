import { createFileRoute } from "@tanstack/react-router";
import { mcpRouteHandler } from "@/features/admin-mcp/mcp-route.server";

/** The team's Claude connector to the admin Problems (read-only, Streamable HTTP). */
export const Route = createFileRoute("/api/mcp")({
  server: {
    handlers: { POST: mcpRouteHandler, GET: mcpRouteHandler, DELETE: mcpRouteHandler },
  },
});
