import { createServerFn } from "@tanstack/react-start";
import { adminMiddleware } from "@/lib/server/middleware";
import { readNewsEntries } from "./news-files.server";

/** `/admin/novidades`: what changed in SellBridge, newest first; admins only. */
export const adminListNews = createServerFn({ method: "GET" })
  .middleware([adminMiddleware])
  .handler(() => readNewsEntries());
