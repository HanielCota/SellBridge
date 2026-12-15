import type { ResellerRegistration } from "@sellbridge/shared/supplier-invoice";
import { eq } from "drizzle-orm";
import type { Database } from "../client.ts";
import { tenantProfile } from "../schema/index.ts";

const UNREGISTERED: ResellerRegistration = { fullName: null, cpf: null, address: null };

/** The reseller's registration, which the supplier's note is made out to. */
export async function loadInvoiceReseller(
  database: Database,
  tenantId: string,
): Promise<ResellerRegistration> {
  const [row] = await database
    .select({
      fullName: tenantProfile.fullName,
      cpf: tenantProfile.cpf,
      address: tenantProfile.billingAddress,
    })
    .from(tenantProfile)
    .where(eq(tenantProfile.tenantId, tenantId));
  return row ?? UNREGISTERED;
}
