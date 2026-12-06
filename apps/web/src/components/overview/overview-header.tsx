import type { ReactNode } from "react";
import type { OverviewStory } from "@/features/overview/overview-copy";

/**
 * The top of the overview: a greeting and one sentence about the period, the filters beside
 * them, and the page action (a new listing) last. The page keeps its name ("Visão geral") for screen readers and the tab title.
 */
export function OverviewHeader({
  greeting,
  story,
  filters,
  action = null,
}: {
  greeting: string;
  story: OverviewStory | string;
  filters: ReactNode;
  action?: ReactNode;
}) {
  return (
    <header className="flex flex-col gap-5 lg:flex-row lg:flex-wrap lg:items-end lg:justify-between">
      <div className="min-w-0 space-y-1.5 lg:min-w-80 lg:flex-1">
        <h1 className="page-title">
          <span className="sr-only">Visão geral: </span>
          <span suppressHydrationWarning>{greeting}</span>
        </h1>
        <StorySentence story={story} />
      </div>
      {filters === null && action === null ? null : (
        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
          {filters}
          {action}
        </div>
      )}
    </header>
  );
}

// Two lines kept on wide screens: a shorter period sentence must not move the filters below it.
function StorySentence({ story }: { story: OverviewStory | string }) {
  if (typeof story === "string") {
    return <p className="max-w-[60ch] text-pretty text-muted-foreground lg:min-h-[2lh]">{story}</p>;
  }
  return (
    <p className="max-w-[60ch] text-pretty text-muted-foreground lg:min-h-[2lh]">
      {story.before}
      {story.amount === null ? null : (
        <strong className="font-medium text-foreground tabular-nums">{story.amount}</strong>
      )}
      {story.after}
    </p>
  );
}
