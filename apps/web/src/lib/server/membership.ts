import {
  membershipsOf,
  firstOrganizationId,
} from "@sellbridge/database/repositories/auth-identity";
import type { ProfileKind } from "@sellbridge/shared/profile-kind";

import { database } from "@/lib/server/database";

export interface Membership {
  organizationId: string;
  /** The profile's name in URLs (`?perfil=`). */
  slug: string;
  /** Seller or supplier (`organization.kind`). */
  kind: ProfileKind;
}
export function listMemberships(userId: string): Promise<Membership[]> {
  return membershipsOf(database, userId);
}
export function findFirstOrganizationId(userId: string) {
  return firstOrganizationId(database, userId);
}
