import { queryOptions } from "@tanstack/react-query";
import { getPublishActivityFn } from "./publish-activity.functions";
import { publishActivityPollInMs } from "./publish-activity-view";

/** Invalidate it after starting a publication so the floating button shows up at once. */
export const publishActivityQueryKey = ["publish-activity"] as const;

const FOLLOW_BATCH_DIALOG_IN_MS = 3000;

interface PublishActivityQueryInput {
  /** The kept round start, read on every fetch. */
  readRoundStart: () => string | null;
  /** While the catalog's batch dialog is polling, follow it just as fast. */
  followBatchDialog: boolean;
}

/**
 * One cache entry per reseller session: a new round or a dismissal never swaps the entry, so the
 * button never blinks while the round start changes.
 */
export const publishActivityQueryOptions = ({
  readRoundStart,
  followBatchDialog,
}: PublishActivityQueryInput) =>
  queryOptions({
    queryKey: publishActivityQueryKey,
    queryFn: () => getPublishActivityFn({ data: { since: readRoundStart() } }),
    refetchOnWindowFocus: true,
    refetchInterval: (query) =>
      followBatchDialog ? FOLLOW_BATCH_DIALOG_IN_MS : publishActivityPollInMs(query.state.data),
  });
