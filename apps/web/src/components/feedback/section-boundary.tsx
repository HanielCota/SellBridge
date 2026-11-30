import { CatchBoundary, useRouter, type ErrorComponentProps } from "@tanstack/react-router";
import { createContext, use, useEffect, useState, type ReactNode } from "react";
import { ErrorState } from "@/components/feedback/error-state";
import { errorMessage, UNEXPECTED_ERROR_MESSAGE } from "@/lib/errors";
import { reportRouteError } from "@/lib/report-route-error";

/**
 * What a broken section says: a message we wrote on purpose, or the section's default
 * ("Esta parte não abriu...") for a bug, whose message means nothing to the person.
 */
export function sectionErrorMessage(error: unknown): string | undefined {
  const message = errorMessage(error);
  return message === UNEXPECTED_ERROR_MESSAGE ? undefined : message;
}

/** The place a section error is reported from: the route template plus the section's name. */
export function sectionReportRoute(routeId: string, section: string): string {
  return `${routeId}#${section}`;
}

const SectionNameContext = createContext("section");

function SectionError({ error, reset }: ErrorComponentProps) {
  const router = useRouter();
  const section = use(SectionNameContext);
  const route = sectionReportRoute(router.state.matches.at(-1)?.routeId ?? "/", section);
  const [report, setReport] = useState<{ error: unknown; id: string | null } | null>(null);
  const reportId = report !== null && report.error === error ? report.id : null;
  useEffect(() => {
    let active = true;
    async function recordError() {
      const id = await reportRouteError(error, route);
      if (active) setReport({ error, id });
    }
    void recordError();
    return () => {
      active = false;
    };
  }, [error, route]);
  async function retry() {
    await router.invalidate();
    reset();
  }
  const message = sectionErrorMessage(error);
  return (
    <ErrorState
      {...(message === undefined ? {} : { message })}
      reportId={reportId}
      onRetry={() => void retry()}
    />
  );
}

interface SectionBoundaryProps {
  /** A short, stable name for the section in error reports (e.g. "api-keys"). */
  section: string;
  children: ReactNode;
}

/**
 * Keeps a failure while drawing one part of a page inside that part: the rest of the page keeps
 * working and the broken part shows the usual error box, with "Tentar de novo".
 */
export function SectionBoundary({ section, children }: SectionBoundaryProps) {
  const router = useRouter();
  return (
    <SectionNameContext value={section}>
      <CatchBoundary getResetKey={() => router.state.location.href} errorComponent={SectionError}>
        {children}
      </CatchBoundary>
    </SectionNameContext>
  );
}
