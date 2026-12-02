import { PageHeader } from "@/components/layout/page-header";
import { Skeleton } from "@/components/ui/skeleton";

/** The page in its own shape while the plan loads: status card with usage, then the plan cards. */
export function BillingSkeleton() {
  return (
    <div className="mx-auto w-full max-w-6xl space-y-8 pb-16">
      <PageHeader title="Assinatura" description="Seu plano, o uso e a mensalidade." />
      <output aria-busy="true" aria-label="Carregando a assinatura" className="block space-y-8">
        <div className="surface-card grid gap-6 rounded-3xl bg-card p-6 sm:p-7 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] lg:gap-10">
          <div className="space-y-3">
            <Skeleton className="h-5 w-24 rounded-full" />
            <Skeleton className="h-7 w-72 max-w-full" />
            <Skeleton className="h-4 w-full max-w-md" />
            <Skeleton className="mt-2 h-10 w-36 rounded-xl" />
          </div>
          <div className="space-y-5 rounded-2xl bg-muted/60 p-5">
            <Skeleton className="h-3.5 w-24" />
            {[0, 1].map((index) => (
              <div key={index} className="space-y-2">
                <Skeleton className="h-4 w-full" />
                <Skeleton className="h-2 w-full rounded-full" />
              </div>
            ))}
          </div>
        </div>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {[0, 1, 2].map((index) => (
            <div key={index} className="surface-card space-y-5 rounded-3xl bg-card p-6">
              <Skeleton className="h-6 w-28" />
              <Skeleton className="h-9 w-36" />
              <div className="space-y-2">
                <Skeleton className="h-4 w-40" />
                <Skeleton className="h-4 w-32" />
              </div>
              <Skeleton className="h-11 w-full rounded-xl" />
            </div>
          ))}
        </div>
      </output>
    </div>
  );
}
