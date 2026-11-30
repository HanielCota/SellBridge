import { useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";

const HEADER_ACTIONS_ID = "header-actions";

/** Where a page's own controls land in the app header, left of search. */
export function HeaderActionsSlot() {
  return <div id={HEADER_ACTIONS_ID} className="contents" />;
}

// The slot is part of the layout and never moves, so there is nothing to subscribe to.
function subscribeToNothing(): () => void {
  return () => undefined;
}

function findSlot(): HTMLElement | null {
  return document.getElementById(HEADER_ACTIONS_ID);
}

function noSlotOnServer(): null {
  return null;
}

/**
 * Renders a page control in the app header. The header is drawn by the layout, outside the page,
 * so the control is portalled there once the page is on screen (nothing on the server).
 */
export function HeaderActions({ children }: { children: ReactNode }) {
  const target = useSyncExternalStore(subscribeToNothing, findSlot, noSlotOnServer);
  if (target === null) {
    return null;
  }
  return createPortal(children, target);
}
