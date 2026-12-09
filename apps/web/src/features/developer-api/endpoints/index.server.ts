import type { DeveloperScope } from "@sellbridge/shared/developer-api";
import { noInput as noBody } from "@/features/public-api/endpoint";
import type { DocumentedOperation } from "@/features/public-api/openapi";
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
import { getDeveloperTicket, listDeveloperTickets } from "./tickets.server";
import { createDeveloperStoreSetup, getDeveloperStoreSetup } from "./store-setups.server";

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

const entryLink = createDeveloperEntryLinkEndpoint;

export const DEVELOPER_OPERATIONS: readonly DocumentedOperation<DeveloperScope>[] = [
  ...READ_OPERATIONS,
  {
    method: "POST",
    path: entryLink.path,
    operationId: entryLink.operationId,
    tag: entryLink.tag,
    summary: entryLink.summary,
    ...(entryLink.description === undefined ? {} : { description: entryLink.description }),
    scope: entryLink.scope,
    params: noBody,
    query: noBody,
    body: entryLink.body,
    response: entryLink.response,
    successStatus: 201,
  },
  {
    method: "POST",
    path: createDeveloperStoreSetup.path,
    operationId: createDeveloperStoreSetup.operationId,
    tag: createDeveloperStoreSetup.tag,
    summary: createDeveloperStoreSetup.summary,
    ...(createDeveloperStoreSetup.description
      ? { description: createDeveloperStoreSetup.description }
      : {}),
    scope: createDeveloperStoreSetup.scope,
    params: noBody,
    query: noBody,
    body: createDeveloperStoreSetup.body,
    response: createDeveloperStoreSetup.response,
    idempotencyKey: true,
    successStatus: 201,
  },
];
