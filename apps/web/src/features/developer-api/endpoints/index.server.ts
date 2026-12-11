import type { DeveloperScope } from "@sellbridge/shared/developer-api";
import type { z } from "zod";
import { noInput as noBody } from "@/features/public-api/endpoint";
import type { DocumentedOperation } from "@/features/public-api/openapi";
import { type DeveloperBodyEndpoint, defaultBodyStatus } from "../developer-endpoint.server";
import {
  createDeveloperPartnerAccount,
  getDeveloperPartnerAccount,
  recordDeveloperPartnerConsents,
} from "./accounts.server";
import { createDeveloperEntryLinkEndpoint } from "./entry-links.server";
import { getDeveloperMe } from "./me.server";
import { getDeveloperOrderHistory } from "./order-history.server";
import { getDeveloperOrder } from "./orders.server";
import { getDeveloperPlanUsage } from "./plan-usage.server";
import {
  getDeveloperCatalogProduct,
  getDeveloperFinancialSummary,
  getDeveloperListing,
  listDeveloperCatalogProducts,
  listDeveloperListings,
  listDeveloperOrders,
  listDeveloperStores,
} from "./organization-reads.server";
import { getDeveloperOrganization, listDeveloperOrganizations } from "./organizations.server";
import {
  listDeveloperSupplierProductChoices,
  listDeveloperSupplierProducts,
  listDeveloperSuppliers,
} from "./suppliers.server";
import { getDeveloperCurrentTerms } from "./terms.server";
import { getDeveloperTicket, listDeveloperTickets } from "./tickets.server";
import { createDeveloperStoreSetup, getDeveloperStoreSetup } from "./store-setups.server";
import { createDeveloperShopeeConnection } from "./shopee-connections.server";
import {
  deleteDeveloperWebhookEndpoint,
  saveDeveloperWebhookEndpoint,
} from "./webhook-endpoint.server";

/**
 * Every developer operation, in the order another project meets them. A new endpoint must be
 * added here to appear in the manual.
 */
export const DEVELOPER_ENDPOINTS = [
  getDeveloperMe,
  listDeveloperSuppliers,
  listDeveloperSupplierProducts,
  listDeveloperSupplierProductChoices,
  listDeveloperOrganizations,
  getDeveloperOrganization,
  getDeveloperPlanUsage,
  listDeveloperStores,
  listDeveloperCatalogProducts,
  getDeveloperCatalogProduct,
  listDeveloperListings,
  getDeveloperListing,
  listDeveloperOrders,
  getDeveloperOrder,
  getDeveloperOrderHistory,
  getDeveloperFinancialSummary,
  listDeveloperTickets,
  getDeveloperTicket,
  getDeveloperStoreSetup,
  getDeveloperPartnerAccount,
  getDeveloperCurrentTerms,
];

/** The endpoints as the manual describes them: the reads, then the entry link. */
const READ_OPERATIONS: DocumentedOperation<DeveloperScope>[] = DEVELOPER_ENDPOINTS.map(
  (endpoint) => ({
    method: "GET",
    path: endpoint.path,
    operationId: endpoint.operationId,
    tag: endpoint.tag,
    summary: endpoint.summary,
    ...(endpoint.description === undefined ? {} : { description: endpoint.description }),
    scope: endpoint.scope,
    params: endpoint.params,
    query: endpoint.query,
    body: noBody,
    response: endpoint.response,
  }),
);

/** A body endpoint as the manual describes it. */
function documentBodyOperation(
  endpoint: DeveloperBodyEndpoint<z.ZodType, z.ZodType, z.ZodType>,
  options: { idempotencyKey: boolean },
): DocumentedOperation<DeveloperScope> {
  const successStatus = defaultBodyStatus(endpoint) === 201 ? 201 : 200;
  return {
    method: endpoint.method ?? "POST",
    path: endpoint.path,
    operationId: endpoint.operationId,
    tag: endpoint.tag,
    summary: endpoint.summary,
    ...(endpoint.description === undefined ? {} : { description: endpoint.description }),
    scope: endpoint.scope,
    params: endpoint.params,
    query: noBody,
    body: endpoint.body,
    response: endpoint.response,
    ...(options.idempotencyKey ? { idempotencyKey: true } : {}),
    successStatus,
  };
}

export const DEVELOPER_OPERATIONS: readonly DocumentedOperation<DeveloperScope>[] = [
  ...READ_OPERATIONS,
  documentBodyOperation(createDeveloperEntryLinkEndpoint, { idempotencyKey: false }),
  documentBodyOperation(createDeveloperStoreSetup, { idempotencyKey: true }),
  documentBodyOperation(createDeveloperPartnerAccount, { idempotencyKey: true }),
  documentBodyOperation(recordDeveloperPartnerConsents, { idempotencyKey: true }),
  documentBodyOperation(createDeveloperShopeeConnection, { idempotencyKey: true }),
  documentBodyOperation(saveDeveloperWebhookEndpoint, { idempotencyKey: false }),
  documentBodyOperation(deleteDeveloperWebhookEndpoint, { idempotencyKey: false }),
];
