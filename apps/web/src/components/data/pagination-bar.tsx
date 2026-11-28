import { AltArrowLeftIcon, AltArrowRightIcon } from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";
import { Button } from "@/components/ui/button";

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
      <div className="flex gap-2">
        <Button
          variant="outline"
          size="sm"
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
        >
          <Icon icon={AltArrowLeftIcon} aria-hidden="true" />
          Anterior
        </Button>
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
