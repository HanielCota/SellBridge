import { pgEnum } from "drizzle-orm/pg-core";
import { BUYER_ADDRESS_RESULTS } from "@sellbridge/shared/buyer-address";
import { PROBLEM_AREAS, PROBLEM_SERVICES } from "@sellbridge/shared/problem-areas";
import { STORED_LOG_LEVELS } from "@sellbridge/shared/server-logs";
import { STOCK_STATES } from "@sellbridge/shared/stock-reservation";
import { STORE_PICKUP_ADDRESS_RESULTS } from "@sellbridge/shared/store-pickup-address";
import { SUPPLIER_CONVERSATION_TOPIC_IDS } from "@sellbridge/shared/supplier-conversation-topics";

export const marketplaceEnum = pgEnum("marketplace", [
  "mock",
  "mercado_livre",
  "shopee",
  "tiktok_shop",
]);

export const storeConnectionStatusEnum = pgEnum("store_connection_status", [
  "connected",
  "expired",
  "error",
  "disconnected",
]);

export const listingTargetStatusEnum = pgEnum("listing_target_status", [
  "pending",
  "publishing",
  "published",
  "error",
  // Published but held at zero stock on the marketplace until the reseller resumes it.
  "paused",
]);

export const orderStatusEnum = pgEnum("order_status", [
  "pending",
  "paid",
  "shipped",
  "delivered",
  "cancelled",
  "returned",
]);

/** What an order item did to the supplier's stock (see shared/domain/stock-reservation.ts). */
export const orderItemStockStateEnum = pgEnum("order_item_stock_state", STOCK_STATES);

export const orderAdjustmentTypeEnum = pgEnum("order_adjustment_type", [
  "refund",
  "return",
  "commission",
]);

export const ticketStatusEnum = pgEnum("ticket_status", ["open", "answered", "closed"]);

/** Kept in step with `TICKET_CATEGORIES` in the shared ticket rules. */
export const ticketCategoryEnum = pgEnum("ticket_category", [
  "order",
  "payment",
  "store",
  "listing",
  "account",
  "other",
]);

/**
 * Who answers a ticket: the SellBridge team (`platform`), or the supplier of the reseller's store
 * (`supplier`, the reseller ↔ supplier support conversations).
 */
export const ticketAudienceEnum = pgEnum("ticket_audience", ["platform", "supplier"]);

/** Kept in step with `SUPPLIER_CONVERSATION_TOPIC_IDS` in the shared topics. */
export const supplierConversationTopicEnum = pgEnum(
  "supplier_conversation_topic",
  SUPPLIER_CONVERSATION_TOPIC_IDS,
);

/** Kept in step with `TICKET_PRIORITIES`; declared from the least to the most urgent. */
export const ticketPriorityEnum = pgEnum("ticket_priority", ["low", "normal", "high", "urgent"]);

/** What changed on a ticket, for its history. Messages live in `ticket_messages`. */
export const ticketEventTypeEnum = pgEnum("ticket_event_type", [
  "status_changed",
  "assigned",
  "priority_changed",
  "category_changed",
  "rated",
  "order_linked",
  "order_unlinked",
  "follower_added",
]);

export const webhookDeliveryStatusEnum = pgEnum("webhook_delivery_status", [
  "pending",
  "succeeded",
  "failed",
]);

/** Kept in step with `CUSTOMER_ISSUE_KINDS` in the shared admin schemas. */
export const customerIssueKindEnum = pgEnum("customer_issue_kind", [
  "store",
  "listings",
  "ticket",
  "onboarding",
  "cooling",
  "courtesy",
]);

/** Kept in step with `NOTIFICATION_CHANNELS` in `@sellbridge/shared/notification-events`. */
export const notificationChannelEnum = pgEnum("notification_channel", ["in_app", "email", "push"]);

/** `skipped`: the channel cannot deliver (push not configured); never retried. */
export const notificationDeliveryStatusEnum = pgEnum("notification_delivery_status", [
  "pending",
  "sent",
  "failed",
  "skipped",
]);

/** ERP accounts a supplier can connect (catalog import and, later, invoices). */
export const erpProviderEnum = pgEnum("erp_provider", ["bling"]);

/** A background read of a supplier's ERP catalog: still reading, ready to import, or failed. */
export const erpCatalogReadStatusEnum = pgEnum("erp_catalog_read_status", [
  "reading",
  "ready",
  "failed",
]);

export const problemAreaEnum = pgEnum("problem_area", PROBLEM_AREAS);

export const problemServiceEnum = pgEnum("problem_service", PROBLEM_SERVICES);

/** A log entry kept in the server log history (debug is never kept). */
export const storedLogLevelEnum = pgEnum("stored_log_level", STORED_LOG_LEVELS);

/** What the last check of a store account's purchase address found (never the address itself). */
export const buyerAddressResultEnum = pgEnum("buyer_address_result", BUYER_ADDRESS_RESULTS);

/** What the last check of a store's pickup and return address found (never the address itself). */
export const storePickupAddressResultEnum = pgEnum(
  "store_pickup_address_result",
  STORE_PICKUP_ADDRESS_RESULTS,
);
