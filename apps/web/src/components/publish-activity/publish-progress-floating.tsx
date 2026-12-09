import { useIsFetching, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useRouter } from "@tanstack/react-router";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { Icon } from "@/components/icons/icon";
import {
  CheckCircleIcon,
  CloseIcon,
  DangerCircleIcon,
  HourglassIcon,
} from "@/components/icons/solar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  publishActivityQueryKey,
  publishActivityQueryOptions,
} from "@/features/publish-activity/publish-activity.queries";
import {
  publishActivityAnnouncement,
  type PublishActivityView,
  publishActivityView,
  type VisiblePublishActivity,
} from "@/features/publish-activity/publish-activity-view";
import {
  clearRoundStart,
  nextRoundStart,
  readRoundStart,
  roundStorageWithFallback,
  writeRoundStart,
} from "@/features/publish-activity/publish-round-storage";
import { cn } from "@/lib/utils";

/** The catalog's batch dialog polls this key; while it does, the button follows just as fast. */
const BATCH_DIALOG_QUERY_KEY = ["bulk-publish-progress"];

const RING_SIZE = 28;
const RING_STROKE = 3;

function ProgressRing({ done, total }: { done: number; total: number }) {
  const radius = (RING_SIZE - RING_STROKE) / 2;
  const length = 2 * Math.PI * radius;
  const filled = total === 0 ? 0 : (done / total) * length;
  const center = RING_SIZE / 2;
  return (
    <svg
      width={RING_SIZE}
      height={RING_SIZE}
      aria-hidden="true"
      className="shrink-0 -rotate-90"
      viewBox={`0 0 ${RING_SIZE} ${RING_SIZE}`}
    >
      <circle
        cx={center}
        cy={center}
        r={radius}
        fill="none"
        strokeWidth={RING_STROKE}
        className="stroke-border"
      />
      <circle
        cx={center}
        cy={center}
        r={radius}
        fill="none"
        strokeWidth={RING_STROKE}
        strokeLinecap="round"
        strokeDasharray={`${filled} ${length}`}
        className="stroke-brand-strong motion-safe:transition-[stroke-dasharray] motion-safe:duration-500"
      />
    </svg>
  );
}

function StateIcon({ view }: { view: VisiblePublishActivity }) {
  if (view.kind === "publishing") {
    return <ProgressRing done={view.done} total={view.total} />;
  }
  if (view.kind === "waiting") {
    return (
      <Icon icon={HourglassIcon} className="size-6 text-muted-foreground" aria-hidden="true" />
    );
  }
  if (view.kind === "done") {
    return <Icon icon={CheckCircleIcon} className="size-6 text-brand-text" aria-hidden="true" />;
  }
  return <Icon icon={DangerCircleIcon} className="size-6 text-destructive" aria-hidden="true" />;
}

function ActivityDetail({
  view,
  onNavigate,
}: {
  view: VisiblePublishActivity;
  onNavigate: () => void;
}) {
  const percent = view.total === 0 ? 0 : Math.round((view.done / view.total) * 100);
  return (
    <div className="space-y-3">
      <p className="text-base font-semibold">{view.heading}</p>
      {view.kind === "publishing" || view.kind === "waiting" ? (
        <div className="h-2 overflow-hidden rounded-full bg-muted" aria-hidden="true">
          <div
            className="h-full rounded-full bg-brand-strong motion-safe:transition-[width] motion-safe:duration-500"
            style={{ width: `${percent}%` }}
          />
        </div>
      ) : null}
      <dl className="space-y-1 text-sm">
        {view.rows.map((row) => (
          <div key={row.key} className="flex justify-between gap-4">
            <dt className="text-muted-foreground">{row.label}</dt>
            <dd
              className={cn(
                "font-semibold tabular-nums",
                row.key === "failed" && "text-destructive",
              )}
            >
              {row.count}
            </dd>
          </div>
        ))}
      </dl>
      {view.note === null ? null : <p className="text-sm text-muted-foreground">{view.note}</p>}
      <Link
        to="/publicacoes"
        search={view.action.onlyErrors ? { status: "error" } : {}}
        onClick={onNavigate}
        className="flex min-h-11 items-center justify-center rounded-full bg-brand px-4 text-sm font-semibold text-brand-ink outline-none focus-visible:ring-4 focus-visible:ring-ring/30"
      >
        {view.action.label}
      </Link>
    </div>
  );
}

/** Same-tab writes; the browser's `storage` event only reaches the other tabs. */
const roundStorage = roundStorageWithFallback(() => window.localStorage);

const ROUND_CHANGED_EVENT = "sellbridge:publish-round-changed";

function subscribeToRoundStart(onChange: () => void): () => void {
  window.addEventListener("storage", onChange);
  window.addEventListener(ROUND_CHANGED_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(ROUND_CHANGED_EVENT, onChange);
  };
}

function useRoundStart(userId: string) {
  const since = useSyncExternalStore(
    subscribeToRoundStart,
    () => readRoundStart(roundStorage, userId),
    () => null,
  );
  const keep = useCallback(
    (next: string | null) => {
      if (next === null) {
        clearRoundStart(roundStorage, userId);
      }
      if (next !== null) {
        writeRoundStart(roundStorage, userId, next);
      }
      window.dispatchEvent(new Event(ROUND_CHANGED_EVENT));
    },
    [userId],
  );
  return { since, keep };
}

function usePublishActivity(userId: string) {
  const { since, keep } = useRoundStart(userId);
  const queryClient = useQueryClient();
  const batchDialogPolling = useIsFetching({ queryKey: BATCH_DIALOG_QUERY_KEY }) > 0;
  const { data, refetch } = useQuery(
    publishActivityQueryOptions({
      readRoundStart: () => readRoundStart(roundStorage, userId),
      followBatchDialog: batchDialogPolling,
    }),
  );

  const router = useRouter();
  useEffect(
    // A page change is when a reseller who just published looks for the button.
    () => router.subscribe("onResolved", () => void refetch()),
    [router, refetch],
  );

  useEffect(() => {
    if (data === undefined) {
      return;
    }
    const inProgress = data.going + data.waitingForCover;
    const next = nextRoundStart(since, {
      inProgress,
      total: inProgress + data.published + data.failed,
      roundStartedAt: data.roundStartedAt,
    });
    if (next !== since) {
      keep(next);
    }
  }, [data, since, keep]);

  const dismiss = useCallback(() => {
    keep(null);
    void queryClient.resetQueries({ queryKey: publishActivityQueryKey });
  }, [keep, queryClient]);

  const view = data === undefined ? HIDDEN : publishActivityView(data);
  return { view, dismiss };
}

const HIDDEN: PublishActivityView = { kind: "hidden" };

const PILL_TONE: Record<VisiblePublishActivity["kind"], string> = {
  publishing: "bg-card ring-1 ring-border",
  waiting: "bg-card ring-1 ring-border",
  done: "bg-card ring-1 ring-border",
  "needs-attention": "bg-card ring-2 ring-destructive",
};

function FloatingPill({
  view,
  onDismiss,
}: {
  view: VisiblePublishActivity;
  onDismiss: () => void;
}) {
  const [open, setOpen] = useState(false);
  const finished = view.kind === "done" || view.kind === "needs-attention";
  return (
    <div
      data-testid="publish-progress-floating"
      data-state={view.kind}
      className={cn(
        "fixed end-4 bottom-[5.5rem] z-40 flex max-w-[calc(100vw-2rem)] items-center rounded-full shadow-lg shadow-black/15 motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-bottom-2 motion-safe:duration-200 [body:has(.app-sidebar-drawer[data-state=open])_&]:hidden",
        PILL_TONE[view.kind],
      )}
    >
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger className="flex min-h-12 min-w-0 items-center gap-2.5 rounded-full ps-3 pe-4 text-sm font-semibold outline-none focus-visible:ring-4 focus-visible:ring-ring/40">
          <StateIcon view={view} />
          <span className="truncate">{view.label}</span>
        </PopoverTrigger>
        <PopoverContent side="top" align="end" className="w-[min(20rem,calc(100vw-2rem))]">
          <ActivityDetail view={view} onNavigate={() => setOpen(false)} />
        </PopoverContent>
      </Popover>
      {finished ? (
        <button
          type="button"
          aria-label="Dispensar aviso da publicação"
          onClick={onDismiss}
          className="-ms-2 me-1 grid size-11 shrink-0 place-items-center rounded-full outline-none focus-visible:ring-4 focus-visible:ring-ring/40"
        >
          <Icon icon={CloseIcon} className="size-5" aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );
}

/**
 * The reseller's publications still going out, on every page (Guilherme, 07/12/2026: "Coloca em
 * alguma tela pra ficar vendo o progresso fora do modal"). It reads the server, so it survives
 * closing the dialog, changing page and reloading.
 */
export function PublishProgressFloating({ userId }: { userId: string }) {
  const { view, dismiss } = usePublishActivity(userId);
  return (
    <>
      <p className="sr-only" aria-live="polite">
        {publishActivityAnnouncement(view)}
      </p>
      {view.kind === "hidden" ? null : <FloatingPill view={view} onDismiss={dismiss} />}
    </>
  );
}
