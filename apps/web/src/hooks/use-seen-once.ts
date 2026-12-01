import { useEffect, useRef, useState } from "react";

/** How much of the element must show before it counts as seen. */
const SEEN_THRESHOLD = 0.3;

/**
 * Whether the element has come into view at least once, so a chart further down the page draws
 * when the reseller scrolls to it instead of while it is still off screen.
 */
export function useSeenOnce<ElementType extends Element>() {
  const ref = useRef<ElementType>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const element = ref.current;
    if (element === null || seen) {
      return undefined;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setSeen(true);
          observer.disconnect();
        }
      },
      { threshold: SEEN_THRESHOLD },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [seen]);
  return { ref, seen };
}
