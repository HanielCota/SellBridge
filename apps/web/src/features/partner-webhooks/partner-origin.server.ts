import { lojaProntaBridgeConfig } from "@sellbridge/database/repositories";
import { environment } from "@/lib/server/environment";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1"]);

/**
 * Whether an address belongs to the Loja Pronta origin the bridge already allows
 * (`LOJA_PRONTA_BRIDGE_ORIGIN`). Plain http on localhost is accepted only outside production.
 */
export function isAllowedPartnerAddress(address: string): boolean {
  const allowed = lojaProntaBridgeConfig()?.origin;
  if (allowed === undefined || !URL.canParse(address)) {
    return false;
  }
  const url = new URL(address);
  if (url.origin !== allowed || url.username !== "" || url.password !== "") {
    return false;
  }
  if (url.protocol === "https:") {
    return true;
  }
  return (
    url.protocol === "http:" &&
    LOCAL_HOSTS.has(url.hostname) &&
    environment.NODE_ENV !== "production"
  );
}
