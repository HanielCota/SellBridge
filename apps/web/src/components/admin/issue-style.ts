import type { AdminTone } from "@/components/admin-console";
import type { IconData } from "@/components/icons/icon";
import type { IssueSeverity } from "@sellbridge/shared/customer-health";
import type { CustomerIssueKind } from "@sellbridge/shared/schemas";
import {
  ListingAlertIcon,
  OnboardingRocketIcon,
  PaymentCardAlertIcon,
  SalesDropIcon,
  StorePausedIcon,
  SupportHeadsetIcon,
} from "@/components/reports/attention-icons";

/** Each issue keeps the animated mark the reseller already sees on their own dashboard. */
export const ISSUE_ICONS: Record<CustomerIssueKind, IconData> = {
  store: StorePausedIcon,
  listings: ListingAlertIcon,
  ticket: SupportHeadsetIcon,
  onboarding: OnboardingRocketIcon,
  cooling: SalesDropIcon,
  courtesy: PaymentCardAlertIcon,
};

/**
 * An issue's outline icon color, with no tile behind it: only a broken state turns red, the rest
 * stays in the muted text color, so the column of icons stays quieter than the titles.
 */
export const SEVERITY_ICON_COLOR: Record<IssueSeverity, string> = {
  danger: "text-destructive",
  warning: "text-muted-foreground",
  info: "text-muted-foreground",
  muted: "text-muted-foreground",
};

/** The admin status tone of each severity, for pills in tables and headers. */
export const SEVERITY_TONE: Record<IssueSeverity, AdminTone> = {
  danger: "danger",
  warning: "warning",
  info: "info",
  muted: "neutral",
};
