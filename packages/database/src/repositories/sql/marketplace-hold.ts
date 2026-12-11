import { MARKETPLACE_HOLD_REASONS } from "@sellbridge/shared/listing-pause-reasons";
import { isNull, notInArray, or } from "drizzle-orm";
import { listingTargets } from "../../schema/index.ts";

export function noMarketplaceHold() {
  return or(
    isNull(listingTargets.pauseReason),
    notInArray(listingTargets.pauseReason, [...MARKETPLACE_HOLD_REASONS]),
  );
}
