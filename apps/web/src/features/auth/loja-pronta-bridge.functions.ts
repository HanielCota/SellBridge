import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";
import { auth } from "@/lib/server/auth";

export const lojaProntaClaimStatus = createServerFn({ method: "GET" }).handler(async () => {
  return auth.api.lojaProntaClaimStatus({ headers: getRequestHeaders() });
});
