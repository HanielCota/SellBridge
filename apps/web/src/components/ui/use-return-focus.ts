import { useRef } from "react";

type AutoFocusHandler = ((event: Event) => void) | undefined;

/**
 * Sends focus back to the control that opened a dialog or sheet when it closes. Radix only does
 * this for a `Trigger`, and most dialogs here open from React state, so without it focus falls to
 * the page start and keyboard users lose their place.
 */
export function useReturnFocus(handlers: {
  onOpenAutoFocus: AutoFocusHandler;
  onCloseAutoFocus: AutoFocusHandler;
}) {
  const openerRef = useRef<HTMLElement | null>(null);

  function onOpenAutoFocus(event: Event) {
    const active = document.activeElement;
    openerRef.current = active instanceof HTMLElement && active !== document.body ? active : null;
    handlers.onOpenAutoFocus?.(event);
  }

  function onCloseAutoFocus(event: Event) {
    handlers.onCloseAutoFocus?.(event);
    const opener = openerRef.current;
    openerRef.current = null;
    if (event.defaultPrevented || opener === null) {
      return;
    }
    if (opener.isConnected) {
      event.preventDefault();
      opener.focus({ preventScroll: true });
    }
  }

  return { onOpenAutoFocus, onCloseAutoFocus };
}
