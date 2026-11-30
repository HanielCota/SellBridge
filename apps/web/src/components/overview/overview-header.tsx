import type { ReactNode } from "react";
import type { OverviewStory } from "@/features/overview/overview-copy";

/**
 * The top of the overview: a greeting and one sentence about the period, the filters beside
 * them. The page keeps its name ("Visão geral") for screen readers and the tab title.
 */
export function OverviewHeader({
  greeting,
  story,
  filters,
}: {
  greeting: string;
  story: OverviewStory | string;
  filters: ReactNode;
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
      {filters}
    </header>
  );
}

function StorySentence({ story }: { story: OverviewStory | string }) {
  if (typeof story === "string") {
    return <p className="max-w-[60ch] text-pretty text-muted-foreground">{story}</p>;
  }
  return (
    <p className="max-w-[60ch] text-pretty text-muted-foreground">
      {story.before}
      {story.amount === null ? null : (
        <strong className="font-medium text-foreground tabular-nums">{story.amount}</strong>
      )}
      {story.after}
    </p>
  );
}
