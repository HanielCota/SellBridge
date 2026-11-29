import { useLayoutEffect, useRef, useState } from "react";
import { AltArrowLeftIcon, AltArrowRightIcon } from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { pageItems, parsePageInput } from "./page-items";

/** The app shell scrolls this panel; pages outside the shell scroll the window. */
const MAIN_PANEL_SELECTOR = `[data-scroll-restoration-id="staff-main-panel"]`;

function scrollPageBy(distance: number): void {
  const panel = document.querySelector(MAIN_PANEL_SELECTOR);
  if (panel !== null && panel.scrollHeight > panel.clientHeight) {
    panel.scrollBy({ top: distance });
    return;
  }
  window.scrollBy({ top: distance });
}

/**
 * Keeps the bar where it was on screen when the page changes: the new page may be taller or
 * shorter, and the reseller should not have to find the buttons again.
 */
function useKeepBarInPlace(page: number) {
  const barRef = useRef<HTMLElement>(null);
  const pending = useRef<{ top: number; fromPage: number } | null>(null);
  // Runs after every render but acts once, when the new page has replaced the old one.
  useLayoutEffect(() => {
    const before = pending.current;
    const bar = barRef.current;
    if (before === null || bar === null || before.fromPage === page) {
      return;
    }
    pending.current = null;
    const drift = bar.getBoundingClientRect().top - before.top;
    if (Math.abs(drift) >= 1) {
      scrollPageBy(drift);
    }
  });
  const rememberPosition = () => {
    const bar = barRef.current;
    pending.current =
      bar === null ? null : { top: bar.getBoundingClientRect().top, fromPage: page };
  };
  return { barRef, rememberPosition };
}

interface PaginationBarProps {
  page: number;
  totalPages: number;
  total: number;
  onPageChange: (page: number) => void;
}

export function PaginationBar({ page, totalPages, total, onPageChange }: PaginationBarProps) {
  const { barRef, rememberPosition } = useKeepBarInPlace(page);
  if (total === 0) {
    return null;
  }
  const goToPage = (target: number) => {
    rememberPosition();
    onPageChange(target);
  };
  return (
    <nav
      ref={barRef}
      aria-label="Paginação"
      className="flex flex-col items-center justify-between gap-3 text-sm sm:flex-row"
    >
      <div className="text-muted-foreground">
        <PageInput key={page} page={page} totalPages={totalPages} onPageChange={goToPage} />
      </div>
      <div className="flex items-center gap-1.5">
        <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => goToPage(page - 1)}>
          <Icon icon={AltArrowLeftIcon} aria-hidden="true" />
          Anterior
        </Button>
        <PageNumbers page={page} totalPages={totalPages} onPageChange={goToPage} />
        <Button
          variant="outline"
          size="sm"
          disabled={page >= totalPages}
          onClick={() => goToPage(page + 1)}
        >
          Próxima
          <Icon icon={AltArrowRightIcon} aria-hidden="true" />
        </Button>
      </div>
    </nav>
  );
}

type PageControlProps = Pick<PaginationBarProps, "page" | "totalPages" | "onPageChange">;

/** On wider screens: the first, last and nearby pages as buttons. */
function PageNumbers({ page, totalPages, onPageChange }: PageControlProps) {
  const items = pageItems(page, totalPages);
  if (items.length <= 1) {
    return null;
  }
  return (
    <ol className="hidden items-center gap-1 sm:flex">
      {items.map((item) => {
        if (item.kind === "gap") {
          return (
            <li key={item.key} aria-hidden="true" className="px-1 text-muted-foreground">
              …
            </li>
          );
        }
        const isCurrent = item.page === page;
        return (
          <li key={item.page}>
            <Button
              variant="ghost"
              size="sm"
              aria-label={`Página ${item.page}`}
              aria-current={isCurrent ? "page" : undefined}
              className={cn(
                "min-w-9 px-2 tabular-nums",
                isCurrent &&
                  "bg-foreground text-background hover:bg-foreground hover:text-background",
              )}
              onClick={() => onPageChange(item.page)}
            >
              {item.page}
            </Button>
          </li>
        );
      })}
    </ol>
  );
}

/** Types any page directly, so page 15 of 30 is one Enter away. */
function PageInput({ page, totalPages, onPageChange }: PageControlProps) {
  const [draft, setDraft] = useState(String(page));
  if (totalPages <= 1) {
    return (
      <span>
        Página {page} de {totalPages}
      </span>
    );
  }
  const commit = () => {
    const target = parsePageInput(draft, totalPages);
    if (target === null || target === page) {
      setDraft(String(page));
      return;
    }
    onPageChange(target);
  };
  return (
    <label className="flex items-center gap-1.5">
      Página
      <input
        type="text"
        inputMode="numeric"
        enterKeyHint="go"
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            commit();
          }
        }}
        onFocus={(event) => event.target.select()}
        aria-label={`Página, de 1 a ${totalPages}`}
        className="h-9 w-14 rounded-[0.625rem] bg-muted px-2 text-center text-sm font-semibold text-foreground tabular-nums outline-none focus-visible:ring-4 focus-visible:ring-ring/30"
      />
      de {totalPages}
    </label>
  );
}
