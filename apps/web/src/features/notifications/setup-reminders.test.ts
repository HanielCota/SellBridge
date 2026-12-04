import { describe, expect, test } from "vitest";
import type { SetupProgress } from "@/features/onboarding/setup-progress";
import { presentNotification } from "./notification-presenter";
import { reminderMoment, setupReminderEvents, type SetupReminderInput } from "./setup-reminders";

const CREATED_AT = new Date("2026-12-01T12:00:00Z");
const HOUR_MILLISECONDS = 60 * 60 * 1000;

function afterHours(hours: number): Date {
  return new Date(CREATED_AT.getTime() + hours * HOUR_MILLISECONDS);
}

const NOTHING_DONE: SetupProgress = {
  hasHolder: false,
  hasSupplier: false,
  hasVerifiedEmail: false,
  hasStore: false,
  hasPublishedListing: false,
};

const ALL_DONE: SetupProgress = {
  hasHolder: true,
  hasSupplier: true,
  hasVerifiedEmail: true,
  hasStore: true,
  hasPublishedListing: true,
};

function input(overrides: Partial<SetupReminderInput>): SetupReminderInput {
  return {
    progress: NOTHING_DONE,
    billing: null,
    accountCreatedAt: CREATED_AT,
    clearedAt: null,
    now: afterHours(1),
    ...overrides,
  };
}

function onlyEvent<TEvent>(events: readonly TEvent[]): TEvent {
  const [event] = events;
  if (event === undefined || events.length !== 1) {
    throw new Error(`Expected one reminder, got ${events.length}`);
  }
  return event;
}

describe("reminderMoment", () => {
  test("stays at the account creation during the first three days", () => {
    const moment = reminderMoment(CREATED_AT, afterHours(71));

    expect(moment).toEqual(CREATED_AT);
  });

  test("moves forward three days at a time", () => {
    const moment = reminderMoment(CREATED_AT, afterHours(73));

    expect(moment).toEqual(afterHours(72));
  });
});

describe("setupReminderEvents", () => {
  test("reminds only the next missing step, leading to its page", () => {
    const progress = {
      ...NOTHING_DONE,
      hasHolder: true,
      hasSupplier: true,
      hasVerifiedEmail: true,
    };

    const events = setupReminderEvents(input({ progress }));

    expect(presentNotification(onlyEvent(events)).href).toBe("/lojas");
    expect(onlyEvent(events).title).toBe("Falta um passo do cadastro: Conecte uma loja");
  });

  test("shows nothing once the setup is done and the plan needs nothing", () => {
    const events = setupReminderEvents(input({ progress: ALL_DONE }));

    expect(events).toEqual([]);
  });

  test("reminds a plan to choose, leading to the plans", () => {
    const events = setupReminderEvents(input({ progress: ALL_DONE, billing: { kind: "no_plan" } }));

    expect(events.map((event) => event.topic)).toEqual(["plan"]);
    expect(presentNotification(onlyEvent(events)).href).toBe("/assinatura");
  });

  test("leaves out a launch transition still far from its end", () => {
    const billing = {
      kind: "transition",
      until: "2027-01-31T03:00:00Z",
      endingSoon: false,
    } as const;

    const events = setupReminderEvents(input({ progress: ALL_DONE, billing }));

    expect(events).toEqual([]);
  });

  test("reminds a launch transition about to end", () => {
    const billing = {
      kind: "transition",
      until: "2026-12-05T03:00:00Z",
      endingSoon: true,
    } as const;

    const events = setupReminderEvents(input({ progress: ALL_DONE, billing }));

    expect(events.map((event) => event.topic)).toEqual(["plan"]);
  });

  test("gives a supplier profile no reminder", () => {
    const events = setupReminderEvents(input({ progress: null, billing: { kind: "no_plan" } }));

    expect(events).toEqual([]);
  });

  test("stays hidden after the bell is cleared until the next three days pass", () => {
    const clearedAt = afterHours(10);

    const hidden = setupReminderEvents(input({ clearedAt, now: afterHours(20) }));
    const back = setupReminderEvents(input({ clearedAt, now: afterHours(73) }));

    expect(hidden).toEqual([]);
    expect(back.map((event) => event.at)).toEqual([afterHours(72)]);
  });
});
