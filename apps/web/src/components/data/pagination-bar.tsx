import { useState } from "react";
import { AltArrowLeftIcon, AltArrowRightIcon } from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { pageItems, parsePageInput } from "./page-items";

/** The app shell scrolls this panel; pages outside the shell scroll the window. */
const MAIN_PANEL_SELECTOR = `[data-scroll-restoration-id="staff-main-panel"]`;

// Same-page navigations keep the scroll on purpose (filters), so a new page has to ask for the top:
// otherwise the next page opens at the bottom where the last one ended.
function scrollPageToTop(): void {
  document.querySelector(MAIN_PANEL_SELECTOR)?.scrollTo({ top: 0 });
  window.scrollTo({ top: 0 });
}

interface PaginationBarProps {
  page: number;
  totalPages: number;
  total: number;
  /** Singular and plural, so a single result reads "1 pedido" and not "1 pedidos". */
  itemLabel: { one: string; other: string };
  onPageChange: (page: number) => void;
}

export function PaginationBar({
  page,
  totalPages,
  total,
  itemLabel,
  onPageChange,
}: PaginationBarProps) {
  if (total === 0) {
    return null;
  }
  const goToPage = (target: number) => {
    onPageChange(target);
    scrollPageToTop();
  };
  return (
    <nav
      aria-label="Paginação"
      className="flex flex-col items-center justify-between gap-3 text-sm sm:flex-row"
    >
      <div className="flex items-center gap-1.5 text-muted-foreground">
        <span>
          {total} {total === 1 ? itemLabel.one : itemLabel.other} ·
        </span>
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
        página {page} de {totalPages}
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
      página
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
