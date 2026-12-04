import {
  findOnboardingProfile,
  getListingActivity,
  isUserEmailVerified,
  listStoreConnections,
} from "@sellbridge/database/repositories";
import { isProductSourceSetupComplete } from "@sellbridge/shared/product-sources";
import { database } from "@/lib/server/database";
import type { SetupProgressSnapshot } from "./setup-progress";

/** Where the account stands in the setup, read from the database. */
export async function loadOnboardingState(
  tenantId: string,
  userId: string,
  storesPromise = listStoreConnections(database, tenantId),
): Promise<SetupProgressSnapshot> {
  const [profile, stores, listings, emailVerified] = await Promise.all([
    findOnboardingProfile(database, tenantId),
    storesPromise,
    getListingActivity(database, tenantId),
    isUserEmailVerified(database, userId),
  ]);
  return {
    hasHolder: profile.holder !== null,
    sellsAsPerson: profile.holder !== null && profile.holder.company === null,
    hasSupplier: isProductSourceSetupComplete(
      profile.productSourceMode,
      profile.starterSupplier?.active === true,
      stores.some((store) => store.supplierIds.length > 0),
    ),
    productSourceMode: profile.productSourceMode,
    // An account that already has a store is past this step; /lojas explains it for a new one.
    hasVerifiedEmail: emailVerified || stores.length > 0,
    hasStore: stores.length > 0,
    hasPublishedListing: listings.hasPublished,
    isPublishing: listings.hasActive,
  };
}
