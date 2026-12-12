/** Which carrier source answers the tracking (env `CARRIER_TRACKING_PROVIDER`). */
export const CARRIER_TRACKING_PROVIDERS = ["off"] as const;
export type CarrierTrackingProviderName = (typeof CARRIER_TRACKING_PROVIDERS)[number];
