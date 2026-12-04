import { Skeleton } from "@/components/ui/skeleton";
import { AdminDetailLayout } from "./admin-layouts";
import { AdminPanel } from "./admin-panel";

const FACT_KEYS = ["a", "b", "c", "d", "e"] as const;
const LINE_KEYS = ["a", "b", "c", "d"] as const;
const TAB_KEYS = ["a", "b", "c", "d"] as const;

/** The record tabs row while the record loads, so the panels under it do not drop when it arrives. */
export function AdminTabsSkeleton() {
  return (
    <div className="admin-tabs" aria-hidden="true">
      {TAB_KEYS.map((key) => (
        <span key={key} className="admin-tab">
          <Skeleton className="h-4 w-20" />
        </span>
      ))}
    </div>
  );
}

function FactsSkeleton() {
  return (
    <div className="admin-facts">
      {FACT_KEYS.map((key) => (
        <div key={key} className="space-y-1.5">
          <Skeleton className="h-3 w-20" />
          <Skeleton className="h-4 w-36 max-w-full" />
        </div>
      ))}
    </div>
  );
}

function SectionSkeleton() {
  return (
    <div className="space-y-4">
      {LINE_KEYS.map((key) => (
        <div key={key} className="flex items-center gap-4">
          <Skeleton className="size-9 shrink-0 rounded-xl" />
          <div className="min-w-0 flex-1 space-y-2">
            <Skeleton className="h-4 w-56 max-w-full" />
            <Skeleton className="h-3.5 w-80 max-w-full" />
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * A record page loading in its own shape: the facts rail beside the open section, so the panels
 * keep their place and nothing jumps when the record arrives.
 */
export function AdminDetailSkeleton({ label }: { label: string }) {
  return (
    <output aria-label={label} className="block">
      <AdminDetailLayout
        aside={
          <AdminPanel title={<Skeleton className="h-5 w-24" />}>
            <FactsSkeleton />
          </AdminPanel>
        }
        main={
          <AdminPanel title={<Skeleton className="h-5 w-40" />}>
            <SectionSkeleton />
          </AdminPanel>
        }
      />
    </output>
  );
}
