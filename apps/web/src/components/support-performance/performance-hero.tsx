import type { StorySegment, StoryTone } from "@/features/support/performance-story";

const TONE_CLASSES: Record<StoryTone, string> = {
  strong: "font-medium text-foreground",
  good: "font-medium text-brand-text",
  bad: "font-medium text-destructive",
};

/**
 * The one-line reading of the period, as the page header's description: numbers stand out, good
 * and bad news in their colors. Spans only, so it sits inside the header's paragraph.
 */
export function Story({ segments }: { segments: readonly StorySegment[] }) {
  return (
    <>
      {segments.map((segment, index) => (
        <span key={index} className={segment.tone ? TONE_CLASSES[segment.tone] : undefined}>
          {segment.text}
        </span>
      ))}
    </>
  );
}
