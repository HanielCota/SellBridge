import { NoteEditIcon } from "@hugeicons/core-free-icons";
import { Icon } from "@/components/icons/icon";
import { Button } from "@/components/ui/button";

/** "Você tem 3 produtos em rascunho", with the singular for one. */
export function draftProductsTitle(count: number): string {
  if (count === 1) {
    return "Você tem 1 produto em rascunho";
  }
  return `Você tem ${count} produtos em rascunho`;
}

interface DraftProductsNoticeProps {
  count: number;
  /** The catalog already on the "Rascunhos" tab. */
  draftsHref: string;
}

/**
 * Products the team imported arrive as drafts and stay out of the resellers' catalog until the
 * supplier completes them; without this notice the supplier never finds out.
 */
export function DraftProductsNotice({ count, draftsHref }: DraftProductsNoticeProps) {
  if (count <= 0) {
    return null;
  }
  return (
    <section
      aria-label="Produtos em rascunho"
      className="surface-card flex flex-col gap-3 rounded-2xl border border-amber-500/30 bg-card px-5 py-4 sm:flex-row sm:items-center sm:justify-between"
    >
      <div className="flex gap-3">
        <Icon
          icon={NoteEditIcon}
          aria-hidden="true"
          className="mt-0.5 size-5 shrink-0 text-amber-700 dark:text-amber-300"
        />
        <div className="space-y-1">
          <h2 className="text-sm font-semibold">{draftProductsTitle(count)}</h2>
          <p className="text-sm text-muted-foreground">
            Os revendedores ainda não veem esses produtos. Para publicar, complete em cada um o NCM,
            a origem, a unidade e o peso.
          </p>
        </div>
      </div>
      <Button variant="outline" className="min-h-11 shrink-0" asChild>
        <a href={draftsHref}>Ver rascunhos</a>
      </Button>
    </section>
  );
}
