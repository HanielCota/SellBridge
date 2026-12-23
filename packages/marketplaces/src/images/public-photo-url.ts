import { hostnameWithoutBrackets, isNonPublicAddress } from "@sellbridge/shared/network-address";

/** The link of a supplier's photo when it is safe to download, null for anything else. */
export function publicPhotoUrl(source: string): URL | null {
  const url = URL.parse(source);
  if (
    url === null ||
    url.protocol !== "https:" ||
    url.username !== "" ||
    url.password !== "" ||
    isNonPublicAddress(hostnameWithoutBrackets(url.hostname))
  ) {
    return null;
  }

  return url;
}
