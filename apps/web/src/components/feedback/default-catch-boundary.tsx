import { DangerTriangleIcon, RefreshCircleIcon } from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";
import { ErrorComponent, useRouter, type ErrorComponentProps } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { NewVersionNotice } from "@/components/layout/new-version-notice";
import { useEffect, useState } from "react";
import { reportRouteError } from "@/lib/report-route-error";
import { useStaleBuildRecovery } from "@/features/app-version/use-stale-build-recovery";

/** A deploy replaced this page's code and reloading once did not bring the new one. */
function StaleBuildError() {
  return (
    <div className="flex min-h-[50svh] flex-col items-center justify-center gap-4 p-6 text-center">
      <Icon icon={RefreshCircleIcon} className="size-10 text-primary" aria-hidden="true" />
      <div className="space-y-1">
        <h1 className="text-lg font-medium">O SellBridge foi atualizado</h1>
        <p className="text-sm text-muted-foreground">
          Esta página ainda está na versão anterior. Recarregue para continuar.
        </p>
      </div>
      <Button onClick={() => window.location.reload()}>Recarregar a página</Button>
    </div>
  );
}

export function DefaultCatchBoundary({ error }: ErrorComponentProps) {
  const router = useRouter();
  // A page left open across a deploy breaks with old code ("Invariant failed", a missing chunk):
  // it reloads once by itself and is not reported, because the error is the deploy, not a bug.
  const staleness = useStaleBuildRecovery();
  const [report, setReport] = useState<{ error: unknown; route: string; id: string | null } | null>(
    null,
  );
  // Route IDs are templates (e.g. $orderId), not URLs containing customer data.
  const route = router.state.matches.at(-1)?.routeId ?? "/";
  const reportId = report && report.error === error && report.route === route ? report.id : null;
  useEffect(() => {
    let active = true;
    async function recordError() {
      if (staleness === "checking") return;
      const id = await reportRouteError(error, route);
      if (active) setReport({ error, route, id });
    }
    void recordError();
    return () => {
      active = false;
    };
  }, [error, route, staleness]);
  if (staleness === "ask") {
    return <StaleBuildError />;
  }
  return (
    <div className="flex min-h-[50svh] flex-col items-center justify-center gap-4 p-6 text-center">
      <Icon icon={DangerTriangleIcon} className="size-10 text-destructive" aria-hidden="true" />
      <div className="space-y-1">
        <h1 className="text-lg font-medium">Esta página não abriu</h1>
        <p className="text-sm text-muted-foreground">
          Toque em Tentar de novo. Se continuar, fale com o Suporte.
        </p>
      </div>
      {import.meta.env.DEV ? <ErrorComponent error={error} /> : null}
      {reportId ? (
        <p className="text-xs text-muted-foreground">
          Se for falar com o Suporte, mande este código: {reportId}
        </p>
      ) : null}
      {/* A page older than the server fails here first: the reload is the real way out. */}
      <NewVersionNotice />
      <Button onClick={() => void router.invalidate()}>Tentar de novo</Button>
    </div>
  );
}
