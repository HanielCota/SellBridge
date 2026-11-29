import {
  ChartDecreaseIcon,
  CreditCardNotAcceptIcon,
  HeadsetIcon,
  PackageAddIcon,
  Rocket01Icon,
  SaleTag02Icon,
  StarCircleIcon,
  StoreRemove01Icon,
  TaskDone01Icon,
} from "@hugeicons/core-free-icons";
import type { IconData } from "@/components/icons/icon";

/**
 * The marks of the "Precisa de você" panel, one per kind of warning. Render them with `Icon` and
 * `weight="tinted"`, so the shape is washed behind its strokes like the rest of the panel.
 */

/** Sales stopped in a store. */
export const StorePausedIcon: IconData = StoreRemove01Icon;
/** A listing needs attention. */
export const ListingAlertIcon: IconData = SaleTag02Icon;
/** The plan payment failed. */
export const PaymentCardAlertIcon: IconData = CreditCardNotAcceptIcon;
/** Someone from the team answered. */
export const SupportHeadsetIcon: IconData = HeadsetIcon;
/** An order waits for a review. */
export const ReviewBubbleIcon: IconData = StarCircleIcon;
/** A store waits for its first products. */
export const CatalogBoxIcon: IconData = PackageAddIcon;
/** The first steps are not done. */
export const OnboardingRocketIcon: IconData = Rocket01Icon;
/** Sales are slipping. */
export const SalesDropIcon: IconData = ChartDecreaseIcon;
/** Nothing needs attention. */
export const ChecklistDoneIcon: IconData = TaskDone01Icon;
