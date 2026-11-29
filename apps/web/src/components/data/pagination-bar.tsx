import { AltArrowLeftIcon, AltArrowRightIcon } from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { pageItems } from "./page-items";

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
  return (
    <nav
      aria-label="Paginação"
      className="flex flex-col items-center justify-between gap-3 text-sm sm:flex-row"
    >
      <p className="text-muted-foreground">
        {total} {total === 1 ? itemLabel.one : itemLabel.other} · página {page} de {totalPages}
      </p>
      <div className="flex items-center gap-1.5">
        <Button
          variant="outline"
          size="sm"
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
        >
          <Icon icon={AltArrowLeftIcon} aria-hidden="true" />
          Anterior
        </Button>
        <PageNumbers page={page} totalPages={totalPages} onPageChange={onPageChange} />
        <PageSelect page={page} totalPages={totalPages} onPageChange={onPageChange} />
        <Button
          variant="outline"
          size="sm"
          disabled={page >= totalPages}
          onClick={() => onPageChange(page + 1)}
        >
          Próxima
          <Icon icon={AltArrowRightIcon} aria-hidden="true" />
        </Button>
      </div>
    </nav>
  );
}

type PageControlProps = Pick<PaginationBarProps, "page" | "totalPages" | "onPageChange">;

/** On wider screens: the numbered pages, so a far page is one click away. */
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

/** On a phone the numbers do not fit, so a page picker takes their place. */
function PageSelect({ page, totalPages, onPageChange }: PageControlProps) {
  if (totalPages <= 1) {
    return null;
  }
  return (
    <label className="sm:hidden">
      <span className="sr-only">Ir para a página</span>
      <select
        value={page}
        onChange={(event) => onPageChange(Number(event.target.value))}
        className="h-9 rounded-[0.625rem] bg-muted px-2.5 text-sm font-semibold tabular-nums"
      >
        {Array.from({ length: totalPages }, (_, index) => index + 1).map((option) => (
          <option key={option} value={option}>
            {option} de {totalPages}
          </option>
        ))}
      </select>
    </label>
  );
}
