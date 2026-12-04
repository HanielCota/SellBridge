import type { SetupReminderEvent, SetupReminderTopic } from "@sellbridge/database/repositories";
import { billingNoticeCopy, type BillingNoticeView } from "@/features/billing/billing-notice";
import {
  findNextStep,
  type SetupProgress,
  type SetupStep,
} from "@/features/onboarding/setup-progress";

const DAY_MILLISECONDS = 24 * 60 * 60 * 1000;

/** A reminder left unanswered comes back as new after this many days (Guilherme, 03/12/2026). */
export const REMINDER_INTERVAL_DAYS = 3;

/** The steps of `SETUP_STEPS`; `sellsAsPerson` is a hint on the dashboard, not a step. */
const TOPIC_OF_STEP: Partial<Record<SetupStep["key"], SetupReminderTopic>> = {
  hasHolder: "holder",
  hasSupplier: "supplier",
  hasVerifiedEmail: "email",
  hasStore: "store",
  hasPublishedListing: "listing",
};

/** Where each reminder leads: the step's own page, or the plans. */
export const SETUP_REMINDER_PATHS: Record<SetupReminderTopic, string> = {
  holder: "/onboarding",
  supplier: "/onboarding",
  email: "/dashboard",
  store: "/lojas",
  listing: "/catalogo",
  plan: "/assinatura",
};

/**
 * The latest reminder moment at or before `now`: the account's creation, then every
 * `REMINDER_INTERVAL_DAYS` after it. Each new moment lands after the last open or clear of the
 * bell, so the reminder shows as new again.
 */
export function reminderMoment(anchor: Date, now: Date): Date {
  const intervalMilliseconds = REMINDER_INTERVAL_DAYS * DAY_MILLISECONDS;
  const elapsed = now.getTime() - anchor.getTime();
  if (elapsed <= 0) {
    return anchor;
  }
  const intervals = Math.floor(elapsed / intervalMilliseconds);
  return new Date(anchor.getTime() + intervals * intervalMilliseconds);
}

/** A launch transition still far from its end is not a reminder yet: nothing to do. */
function planNeedsAction(notice: BillingNoticeView): boolean {
  return notice.kind !== "transition" || notice.endingSoon;
}

export interface SetupReminderInput {
  /** Null for a supplier profile, whose setup lives in its panel header. */
  progress: SetupProgress | null;
  /** Null when billing is off or nothing about the plan needs the reseller. */
  billing: BillingNoticeView | null;
  /** When the account was created: the reminders' clock. */
  accountCreatedAt: Date;
  /** The last time the person emptied the bell; reminders up to it stay hidden. */
  clearedAt: Date | null;
  now: Date;
}

/**
 * Bell reminders of what is still missing: the next setup step and, apart from it, the plan.
 * They disappear as soon as the item is done and come back every few days until then.
 */
export function setupReminderEvents(input: SetupReminderInput): SetupReminderEvent[] {
  const at = reminderMoment(input.accountCreatedAt, input.now);
  if (input.clearedAt !== null && at <= input.clearedAt) {
    return [];
  }
  const reminders: SetupReminderEvent[] = [];
  const step = input.progress === null ? undefined : findNextStep(input.progress);
  const topic = step === undefined ? undefined : TOPIC_OF_STEP[step.key];
  if (step !== undefined && topic !== undefined) {
    reminders.push({
      kind: "setup_reminder",
      entityId: topic,
      at,
      topic,
      title: `Falta um passo do cadastro: ${step.title}`,
      detail: step.description,
    });
  }
  if (input.progress !== null && input.billing !== null && planNeedsAction(input.billing)) {
    const copy = billingNoticeCopy(input.billing);
    reminders.push({
      kind: "setup_reminder",
      entityId: "plan",
      at,
      topic: "plan",
      title: copy.title,
      detail: copy.description,
    });
  }
  return reminders;
}
