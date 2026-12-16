import { readSupplierFiscalProfile } from "@sellbridge/shared/supplier-fiscal";
import { AVAILABLE_INVOICE_MODELS, type InvoiceModel } from "@sellbridge/shared/supplier-invoice";
import { and, eq, isNotNull, isNull, sql } from "drizzle-orm";
import type { DatabaseExecutor } from "../client.ts";
import { supplierErpConnections, suppliers } from "../schema/index.ts";

/** Profiles saved before the model existed read as the direct note (`supplierFiscalProfileSchema`). */
const choseOnBehalf = sql`${suppliers.fiscalProfile}->>'invoiceModel' = 'on_behalf'`;
const sendsDirectNote = sql`${suppliers.fiscalProfile} is not null
  and coalesce(${suppliers.fiscalProfile}->>'invoiceModel', 'direct') = 'direct'`;

/**
 * Venda à ordem's notes go out through the supplier's Bling: choosing the model is what turns
 * them on, so there is no second switch to forget. Turns emission on for the connected Bling of
 * a supplier on venda à ordem, from `now` (earlier parcels stay out); a date already set stays.
 * Returns whether a connection was turned on or kept on.
 */
export async function turnOnOnBehalfInvoicing(
  database: DatabaseExecutor,
  supplierId: string,
  now: Date = new Date(),
): Promise<boolean> {
  const onBehalfSupplier = database
    .select({ id: suppliers.id })
    .from(suppliers)
    .where(and(eq(suppliers.id, supplierId), choseOnBehalf));
  const updated = await database
    .update(supplierErpConnections)
    .set({
      invoiceEnabledAt: sql`coalesce(${supplierErpConnections.invoiceEnabledAt}, ${now.toISOString()}::timestamptz)`,
    })
    .where(
      and(
        eq(supplierErpConnections.supplierId, supplierId),
        eq(supplierErpConnections.provider, "bling"),
        eq(supplierErpConnections.status, "connected"),
        sql`exists (${onBehalfSupplier})`,
      ),
    )
    .returning({ id: supplierErpConnections.id });
  return updated.length > 0;
}

/** "Como sai a nota" as saved; null until the supplier saves its fiscal data. */
export async function getSavedInvoiceModel(
  database: DatabaseExecutor,
  supplierId: string,
): Promise<InvoiceModel | null> {
  const [row] = await database
    .select({ fiscalProfile: suppliers.fiscalProfile })
    .from(suppliers)
    .where(eq(suppliers.id, supplierId));
  return readSupplierFiscalProfile(row?.fiscalProfile ?? null)?.invoiceModel ?? null;
}

/** Whether the supplier is on venda à ordem, the model whose notes cannot be turned off alone. */
export async function isOnBehalfSupplier(
  database: DatabaseExecutor,
  supplierId: string,
): Promise<boolean> {
  const [row] = await database
    .select({ id: suppliers.id })
    .from(suppliers)
    .where(and(eq(suppliers.id, supplierId), choseOnBehalf));
  return row !== undefined;
}

/**
 * The supplier chose venda à ordem but no connected Bling issues its notes: its labels go out
 * without the remessa. Since choosing the model turns the notes on, this is a Bling that is not
 * connected (never, or no longer). The panel's "Precisa de você" warns about it.
 */
export async function isOnBehalfInvoiceOff(
  database: DatabaseExecutor,
  supplierId: string,
): Promise<boolean> {
  const issuing = database
    .select({ id: supplierErpConnections.id })
    .from(supplierErpConnections)
    .where(
      and(
        eq(supplierErpConnections.supplierId, suppliers.id),
        eq(supplierErpConnections.status, "connected"),
        isNotNull(supplierErpConnections.invoiceEnabledAt),
      ),
    );
  const [row] = await database
    .select({ id: suppliers.id })
    .from(suppliers)
    .where(and(eq(suppliers.id, supplierId), choseOnBehalf, sql`not exists (${issuing})`));
  return row !== undefined;
}

/**
 * The supplier sends the note directly to the buyer and never said it means to: the model
 * decided on 18/11/2026 is venda à ordem, and suppliers from before it read as direct. Nothing
 * changes by itself; the panel asks the supplier to choose (decision of 04/12/2026).
 */
export async function isDirectInvoiceUnconfirmed(
  database: DatabaseExecutor,
  supplierId: string,
): Promise<boolean> {
  if (AVAILABLE_INVOICE_MODELS.includes("on_behalf")) {
    return isDirectNoteNotKept(database, supplierId);
  }
  // Venda à ordem is set aside (14/12/2026): with one model left there is nothing to confirm.
  return false;
}

async function isDirectNoteNotKept(
  database: DatabaseExecutor,
  supplierId: string,
): Promise<boolean> {
  const [row] = await database
    .select({ id: suppliers.id })
    .from(suppliers)
    .where(
      and(eq(suppliers.id, supplierId), sendsDirectNote, isNull(suppliers.directInvoiceKeptAt)),
    );
  return row !== undefined;
}

/**
 * "Manter direto para o cliente": records that the supplier keeps the direct note, so the panel
 * stops asking. Returns false when the supplier is not on the direct note (nothing to keep).
 */
export async function keepDirectInvoice(
  database: DatabaseExecutor,
  supplierId: string,
  now: Date = new Date(),
): Promise<boolean> {
  const updated = await database
    .update(suppliers)
    .set({ directInvoiceKeptAt: now })
    .where(and(eq(suppliers.id, supplierId), sendsDirectNote))
    .returning({ id: suppliers.id });
  return updated.length > 0;
}
