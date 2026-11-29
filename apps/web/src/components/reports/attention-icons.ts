import {
  CardIcon,
  ChatSquareQuoteIcon,
  ChecklistIcon,
  GraphDownIcon,
  HeadphonesRoundSoundIcon,
  LayersMinimalisticIcon,
  Rocket2Icon,
  ShopIcon,
  TagHorizontalIcon,
} from "@/components/icons/solar";
import type { IconData } from "@/components/icons/icon";

/**
 * The marks of the "Precisa de você" panel, one per kind of warning. Render them with `Icon`, as
 * the same outline every other icon uses.
 */

/** Sales stopped in a store. */
export const StorePausedIcon: IconData = ShopIcon;
/** A listing needs attention. */
export const ListingAlertIcon: IconData = TagHorizontalIcon;
/** The plan payment failed. */
export const PaymentCardAlertIcon: IconData = CardIcon;
/** Someone from the team answered. */
export const SupportHeadsetIcon: IconData = HeadphonesRoundSoundIcon;
/** An order waits for a review. */
export const ReviewBubbleIcon: IconData = ChatSquareQuoteIcon;
/** A store waits for its first products. */
export const CatalogBoxIcon: IconData = LayersMinimalisticIcon;
/** The first steps are not done. */
export const OnboardingRocketIcon: IconData = Rocket2Icon;
/** Sales are slipping. */
export const SalesDropIcon: IconData = GraphDownIcon;
/** Nothing needs attention. */
export const ChecklistDoneIcon: IconData = ChecklistIcon;
