import type { Database } from "@sellbridge/database";
import {
  listFeeCheckCandidates,
  saveFeeChecks,
  type FeeCheckCandidate,
  type FeeCheckState,
} from "@sellbridge/database/repositories";
import {
  readReceivedSplits,
  type AsaasReceivedSplit,
  type AsaasSettings,
} from "@sellbridge/payments/asaas";
import { logger } from "@sellbridge/shared/logger";
import {
  isPlatformFeeProblem,
  PLATFORM_FEE_PROBLEM_TEXTS,
  platformFeeVerdictOf,
  type PlatformFeeVerdict,
} from "@sellbridge/shared/platform-fee-check";

/** The job's name on the supplier payments queue, which already runs one job at a time. */
export const PLATFORM_FEE_CHECK_JOB = "check-platform-fee";
export const PLATFORM_FEE_CHECK_EVERY_IN_MS = 60 * 60 * 1000;

/** 100 pages of 100 splits: about 100 of Asaas's 25,000 calls per 12 hours, each hour. */
const MAX_SPLIT_PAGES = 100;
const CANDIDATE_PAGE_SIZE = 500;

export interface PlatformFeeCheckDependencies {
  readonly database: Database;
  /** Null while Asaas is off: the job then does nothing. */
  readonly settings: AsaasSettings | null;
  readonly fetchImplementation?: (input: string, init?: RequestInit) => Promise<Response>;
  readonly now?: () => Date;
}

export interface PlatformFeeCheckRound {
  splitsRead: number;
  complete: boolean;
  checked: number;
  changed: number;
  flagged: number;
}

interface RoundContext {
  readonly splitsByPayment: ReadonlyMap<string, AsaasReceivedSplit>;
  readonly complete: boolean;
  readonly readStartedAt: Date;
}

/** A charge carries one split to SellBridge; were there more, a live one wins over a cancelled one. */
function splitsByPaymentOf(splits: readonly AsaasReceivedSplit[]) {
  const byPayment = new Map<string, AsaasReceivedSplit>();
  for (const split of splits) {
    const kept = byPayment.get(split.paymentId);
    if (kept === undefined || kept.status === "CANCELLED") {
      byPayment.set(split.paymentId, split);
    }
  }
  return byPayment;
}

/**
 * A parcel with no split can only be called missing when the whole list was read before it was
 * paid: a charge paid after the read started may simply not be in it yet.
 */
function canJudge(
  candidate: FeeCheckCandidate,
  split: AsaasReceivedSplit | undefined,
  round: RoundContext,
) {
  if (split !== undefined) {
    return true;
  }
  return round.complete && candidate.paidAt.getTime() < round.readStartedAt.getTime();
}

function flaggedAtOf(
  candidate: FeeCheckCandidate,
  verdict: PlatformFeeVerdict,
  now: Date,
): Date | null {
  if (!isPlatformFeeProblem(verdict)) {
    return null;
  }
  const current = candidate.current;
  if (current !== null && current.verdict === verdict && current.flaggedAt !== null) {
    return current.flaggedAt;
  }
  return now;
}

function stateOf(
  candidate: FeeCheckCandidate,
  split: AsaasReceivedSplit | undefined,
  now: Date,
): FeeCheckState {
  const verdict = platformFeeVerdictOf(candidate, split ?? null);
  return {
    verdict,
    asaasSplitId: split?.splitId ?? null,
    splitStatus: split?.status ?? null,
    splitCancellationReason: split?.cancellationReason ?? null,
    receivedFeeCents: split?.totalValueCents ?? null,
    splitCreditDate: split?.creditDate ?? null,
    flaggedAt: flaggedAtOf(candidate, verdict, now),
  };
}

function sameState(current: FeeCheckState | null, next: FeeCheckState): boolean {
  if (current === null) {
    return false;
  }
  return (
    current.verdict === next.verdict &&
    current.asaasSplitId === next.asaasSplitId &&
    current.splitStatus === next.splitStatus &&
    current.splitCancellationReason === next.splitCancellationReason &&
    current.receivedFeeCents === next.receivedFeeCents &&
    current.splitCreditDate === next.splitCreditDate &&
    current.flaggedAt?.getTime() === next.flaggedAt?.getTime()
  );
}

/** Sends a newly found problem to the Problemas page, once per parcel and verdict. */
function reportProblem(candidate: FeeCheckCandidate, state: FeeCheckState): void {
  const verdict = state.verdict;
  if (!isPlatformFeeProblem(verdict)) {
    return;
  }
  logger.warn("asaas.payment_fee_mismatch", {
    reason: PLATFORM_FEE_PROBLEM_TEXTS[verdict],
    problemKey: candidate.id,
    shipmentPaymentId: candidate.id,
    supplierId: candidate.supplierId,
    verdict,
    expectedFeeCents: candidate.platformFeeCents,
    receivedFeeCents: state.receivedFeeCents,
    splitStatus: state.splitStatus,
    splitCancellationReason: state.splitCancellationReason,
  });
}

async function checkPage(
  database: Database,
  candidates: readonly FeeCheckCandidate[],
  round: RoundContext,
  now: Date,
): Promise<{ checked: number; changed: number; flagged: number }> {
  const rows: (FeeCheckState & { shipmentPaymentId: string; foundAt: Date })[] = [];
  let checked = 0;
  let flagged = 0;
  for (const candidate of candidates) {
    const split = round.splitsByPayment.get(candidate.providerPaymentId);
    if (!canJudge(candidate, split, round)) {
      continue;
    }
    checked += 1;
    const state = stateOf(candidate, split, now);
    if (sameState(candidate.current, state)) {
      continue;
    }
    if (state.flaggedAt === now) {
      reportProblem(candidate, state);
      flagged += 1;
    }
    rows.push({ ...state, shipmentPaymentId: candidate.id, foundAt: now });
  }
  await saveFeeChecks(database, rows);
  return { checked, changed: rows.length, flagged };
}

async function checkAllPayments(
  database: Database,
  round: RoundContext,
  now: Date,
): Promise<{ checked: number; changed: number; flagged: number }> {
  const totals = { checked: 0, changed: 0, flagged: 0 };
  let afterId: string | null = null;
  for (;;) {
    // Each page starts after the last one, so the pages are read one after the other.
    const candidates = await listFeeCheckCandidates(database, {
      afterId,
      limit: CANDIDATE_PAGE_SIZE,
    });
    const page = await checkPage(database, candidates, round, now);
    totals.checked += page.checked;
    totals.changed += page.changed;
    totals.flagged += page.flagged;
    const last = candidates.at(-1);
    if (last === undefined || candidates.length < CANDIDATE_PAGE_SIZE) {
      return totals;
    }
    afterId = last.id;
  }
}

/**
 * The hourly 4% check: reads every split SellBridge's Asaas wallet received, matches each to its
 * paid parcel by the charge id and records what became of SellBridge's share. A share that did
 * not arrive whole goes to the Problemas page once.
 */
export function createPlatformFeeCheckProcessor(dependencies: PlatformFeeCheckDependencies) {
  return async function checkPlatformFee(): Promise<PlatformFeeCheckRound | null> {
    const settings = dependencies.settings;
    if (settings === null) {
      return null;
    }
    const readStartedAt = dependencies.now?.() ?? new Date();
    const read = await readReceivedSplits(
      { fetchImplementation: dependencies.fetchImplementation ?? fetch, baseUrl: settings.apiUrl },
      { apiKey: settings.apiKey, maxPages: MAX_SPLIT_PAGES },
    );
    if (!read.complete) {
      logger.warn("asaas.payment_fee_check_incomplete", {
        reason:
          "A conferência dos 4% leu só os repasses mais recentes. Parcelas sem repasse ficaram sem conferir nesta rodada.",
        splitsRead: read.splits.length,
      });
    }
    const round: RoundContext = {
      splitsByPayment: splitsByPaymentOf(read.splits),
      complete: read.complete,
      readStartedAt,
    };
    const totals = await checkAllPayments(dependencies.database, round, readStartedAt);
    const result = { splitsRead: read.splits.length, complete: read.complete, ...totals };
    logger.info("asaas.payment_fee_check_round", { ...result });
    return result;
  };
}
