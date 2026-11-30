import { useEffect, useRef, useState } from "react";
import { countUpValue } from "@/lib/count-up";
import { useReducedMotion } from "./use-reduced-motion";

const COUNT_DURATION_IN_MS = 450;

/**
 * The number to show: on the first paint the value itself; when it changes (another period),
 * it counts from the old value to the new one, unless the person asked for less motion.
 */
export function useCountingNumber(target: number): number {
  const reduced = useReducedMotion();
  const [shown, setShown] = useState(target);
  const shownRef = useRef(target);

  useEffect(() => {
    const from = shownRef.current;
    if (reduced || from === target) {
      shownRef.current = target;
      setShown(target);
      return undefined;
    }
    const start = performance.now();
    let frame = 0;
    const step = (now: number) => {
      const value = countUpValue(from, target, (now - start) / COUNT_DURATION_IN_MS);
      shownRef.current = value;
      setShown(value);
      if (now - start < COUNT_DURATION_IN_MS) {
        frame = requestAnimationFrame(step);
      }
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [target, reduced]);

  return shown;
}
