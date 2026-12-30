import {
  countOpenMoneyProblems,
  getProblemEvent,
  listProblemEvents,
  setProblemResolved,
} from "@sellbridge/database/repositories";
import { conflictError, notFoundError } from "@sellbridge/shared/errors";
import { logger } from "@sellbridge/shared/logger";
import {
  PROBLEM_PERIOD_HOURS,
  problemIdSchema,
  problemPageRequestSchema,
  setProblemResolvedSchema,
} from "@sellbridge/shared/schemas";
import { createServerFn } from "@tanstack/react-start";
import { database } from "@/lib/server/database";
import { staffMiddleware } from "@/lib/server/middleware";
import { decodeProblemCursor, encodeProblemCursor } from "./problem-cursor";
import { problemRetryOf } from "./problem-retry";
import { technicalDetailsOf, withScreenMessage } from "./problem-screen-text";
import { runProblemRetry } from "./problem-retry.server";

const PAGE_SIZE = 25;
const HOUR_MILLISECONDS = 60 * 60 * 1000;
const NOT_FOUND_MESSAGE = "Este problema não existe mais: some depois de 30 dias sem acontecer.";

/**
 * `/admin/problemas`: errors with their context are for the people who fix them, so only roles
 * with `audit.view` (admins) read or change them, checked on every call.
 */
export const adminListProblems = createServerFn({ method: "GET" })
  .middleware([staffMiddleware("audit.view")])
  .validator(problemPageRequestSchema)
  .handler(async ({ data }) => {
    const since = new Date(Date.now() - PROBLEM_PERIOD_HOURS[data.period] * HOUR_MILLISECONDS);
    const page = await listProblemEvents(database, {
      status: data.status,
      area: data.area,
      since,
      cursor: decodeProblemCursor(data.cursor),
      limit: PAGE_SIZE,
    });
    return {
      items: page.items.map(withScreenMessage),
      nextCursor: encodeProblemCursor(page.nextCursor),
    };
  });

/** The "Problemas" tab counter: refunds and held payments still waiting for the team. */
export const adminCountOpenMoneyProblems = createServerFn({ method: "GET" })
  .middleware([staffMiddleware("audit.view")])
  .handler(async () => await countOpenMoneyProblems(database));

/** The protected payment a "needs a decision" problem is about, for its two buttons. */
function heldPaymentIdOf(event: string, context: Record<string, unknown>): string | null {
  const id = context.shipmentPaymentId;
  return event === "asaas.held_payment_needs_decision" && typeof id === "string" ? id : null;
}

/** The payment a refused refund is about: the team gives it back by hand, with a guide. */
function manualRefundIdOf(event: string, context: Record<string, unknown>): string | null {
  const id = context.shipmentPaymentId;
  return event === "asaas.refund_refused" && typeof id === "string" ? id : null;
}

/** Problems whose refund the team starts, or asks again, with its own button. */
const TEAM_REFUND_EVENTS: ReadonlySet<string> = new Set([
  "asaas.late_parcel_needs_team",
  "asaas.refund_refused",
]);

function teamRefundIdOf(event: string, context: Record<string, unknown>): string | null {
  const id = context.shipmentPaymentId;
  return TEAM_REFUND_EVENTS.has(event) && typeof id === "string" ? id : null;
}

const TRACE_ID_PATTERN = /^[0-9a-f]{16}$/;

/** The trace number of the latest occurrence, to open its whole path in "Registros". */
function traceIdOf(context: Record<string, unknown>): string | null {
  const traceId = context.traceId;
  return typeof traceId === "string" && TRACE_ID_PATTERN.test(traceId) ? traceId : null;
}

export const adminGetProblem = createServerFn({ method: "GET" })
  .middleware([staffMiddleware("audit.view")])
  .validator(problemIdSchema)
  .handler(async ({ data }) => {
    const problem = await getProblemEvent(database, data.problemId);
    if (problem === null) {
      throw notFoundError(NOT_FOUND_MESSAGE);
    }
    const { context, ...summary } = problem;
    return {
      ...withScreenMessage(summary),
      technicalDetails: technicalDetailsOf(problem, context),
      heldPaymentId: heldPaymentIdOf(problem.event, context),
      manualRefundId: manualRefundIdOf(problem.event, context),
      teamRefundId: teamRefundIdOf(problem.event, context),
      canRetry: problemRetryOf(problem.event, context) !== null,
      traceId: traceIdOf(context),
    };
  });

export const adminSetProblemResolved = createServerFn({ method: "POST" })
  .middleware([staffMiddleware("audit.view")])
  .validator(setProblemResolvedSchema)
  .handler(async ({ data, context }) => {
    const updated = await setProblemResolved(database, {
      id: data.problemId,
      resolvedById: data.resolved ? context.userId : null,
      now: new Date(),
    });
    if (!updated) {
      throw notFoundError(NOT_FOUND_MESSAGE);
    }
    return { resolved: data.resolved };
  });

/**
 * "Tentar de novo": runs again the marketplace event or the worker job the problem is about and
 * marks the problem resolved; a new failure opens it again on the list.
 */
export const adminRetryProblem = createServerFn({ method: "POST" })
  .middleware([staffMiddleware("audit.view")])
  .validator(problemIdSchema)
  .handler(async ({ data, context }) => {
    const problem = await getProblemEvent(database, data.problemId);
    if (problem === null) {
      throw notFoundError(NOT_FOUND_MESSAGE);
    }
    const retry = problemRetryOf(problem.event, problem.context);
    if (retry === null) {
      throw conflictError("Este problema não tem como tentar de novo daqui.");
    }
    const outcome = await runProblemRetry(retry);
    await setProblemResolved(database, {
      id: problem.id,
      resolvedById: context.userId,
      now: new Date(),
      expectedOccurrences: problem.occurrences,
    });
    logger.info("problem.retried", { problemId: problem.id, kind: retry.kind });
    return { message: outcome.message };
  });
