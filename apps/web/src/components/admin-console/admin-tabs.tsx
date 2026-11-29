import { Link, type LinkProps } from "@tanstack/react-router";
import { useEffect, useRef } from "react";

export interface AdminTab {
  key: string;
  label: string;
  /** Where the view lives: `{ to, search, params }`, as for a `Link`. */
  link: LinkProps;
  /** How many items wait in that view; hidden at zero. */
  count?: number;
}

const count = new Intl.NumberFormat("pt-BR");

const EXACT_MATCH = { exact: true, includeSearch: true } as const;

/**
 * On a narrow screen the bar scrolls sideways: bring the open view into sight, so the page never
 * opens on a bar whose marked tab is hidden past the edge.
 */
function useCurrentTabInView(current: string) {
  const barRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const bar = barRef.current;
    if (bar === null) return;
    const tab = bar.querySelector<HTMLElement>(`[data-tab="${CSS.escape(current)}"]`);
    if (tab === null) return;
    const overflowsRight = tab.offsetLeft + tab.offsetWidth > bar.scrollLeft + bar.clientWidth;
    const overflowsLeft = tab.offsetLeft < bar.scrollLeft;
    if (!overflowsRight && !overflowsLeft) return;
    bar.scrollLeft = tab.offsetLeft - (bar.clientWidth - tab.offsetWidth) / 2;
  }, [current]);
  return barRef;
}

/**
 * Sub-views of one admin page as an underlined tab bar that closes the page head (each a real
 * link, so the view lives in the address). The current one is marked by `current`, not by the
 * router, because views often differ only in the search.
 */
export function AdminTabs({
  tabs,
  current,
  label,
}: {
  tabs: readonly AdminTab[];
  current: string;
  label: string;
}) {
  const barRef = useCurrentTabInView(current);
  return (
    <nav ref={barRef} aria-label={label} className="admin-tabs">
      {tabs.map((tab) => (
        <Link
          key={tab.key}
          {...tab.link}
          // The router marks a link active on any page under its path (`/admin/fornecedores` on
          // `/admin/fornecedores/analise`); only an exact match may add its own `aria-current`.
          activeOptions={EXACT_MATCH}
          aria-current={tab.key === current ? "page" : undefined}
          data-tab={tab.key}
          className="admin-tab"
        >
          {tab.label}
          {tab.count === undefined || tab.count === 0 ? null : (
            <span className="admin-tab-count">{count.format(tab.count)}</span>
          )}
        </Link>
      ))}
    </nav>
  );
}
