import {
  AltArrowDownIcon,
  ArrowRightUpIcon,
  Book2Icon,
  CodeSquareIcon,
  LockIcon,
} from "@/components/icons/solar";
import { useQuery } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { Icon, type IconData } from "@/components/icons/icon";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { apiKeysSummary, webhooksSummary } from "@/features/integrations/integration-summary";
import { apiKeysQueryOptions } from "@/features/public-api/api-keys.queries";
import { webhookEndpointsQueryOptions } from "@/features/public-api/webhooks.queries";
import { cn } from "@/lib/utils";

const API_DOCS_URL = "/api/v1/docs";
const OPENAPI_URL = "/api/v1/openapi.json";

/**
 * The Integrações page: the header, then the blocks in the order they are passed (the integrations
 * a reseller uses first, what only a programmer uses last).
 */
export function IntegrationsLayout({ children }: { children: ReactNode }) {
  return (
    <div className="grid gap-8">
      <PageHeader
        title="Integrações"
        description="Conecte o SellBridge ao seu ERP e aos sistemas que a sua empresa já usa."
      />
      {children}
    </div>
  );
}

/** Shown while an admin uses the app as this customer: keys and webhooks stay read-only. */
export function IntegrationsLockNotice() {
  return (
    <div
      role="note"
      className="motion-rise flex items-start gap-3 rounded-2xl bg-muted/70 px-4 py-3 text-sm text-muted-foreground"
    >
      <Icon icon={LockIcon} aria-hidden="true" className="mt-0.5 size-4 flex-none" />
      <p>Chaves de API e webhooks ficam travados enquanto você usa o app como este cliente.</p>
    </div>
  );
}

function DocumentationLinks() {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button asChild variant="outline" size="sm">
        <a href={API_DOCS_URL} target="_blank" rel="noreferrer">
          <Icon icon={Book2Icon} aria-hidden="true" />
          Documentação técnica
          <span className="sr-only">(abre em nova aba)</span>
        </a>
      </Button>
      <Button asChild variant="ghost" size="sm">
        <a href={OPENAPI_URL} target="_blank" rel="noreferrer">
          Arquivo OpenAPI
          <Icon icon={ArrowRightUpIcon} aria-hidden="true" className="motion-nudge" />
          <span className="sr-only">(abre em nova aba)</span>
        </a>
      </Button>
    </div>
  );
}

/** "API: 1 chave ativa · Webhooks: nenhum cadastrado", or null while either still loads. */
function useDeveloperSummary(): { line: string | null; inUse: boolean } {
  const apiKeys = useQuery(apiKeysQueryOptions()).data;
  const endpoints = useQuery(webhookEndpointsQueryOptions()).data;
  if (apiKeys === undefined || endpoints === undefined) {
    return { line: null, inUse: false };
  }
  const keys = apiKeysSummary(apiKeys);
  const hooks = webhooksSummary(endpoints);
  return {
    line: `API: ${keys.label.toLowerCase()} · Webhooks: ${hooks.label.toLowerCase()}`,
    inUse: apiKeys.length > 0 || endpoints.length > 0,
  };
}

function DeveloperAreaHeading({ summary }: { summary: string | null }) {
  return (
    <div className="flex min-w-0 items-start gap-3.5">
      <span className="grid size-10 flex-none place-items-center rounded-xl bg-muted text-muted-foreground">
        <Icon icon={CodeSquareIcon} aria-hidden="true" className="size-5" />
      </span>
      <div className="grid min-w-0 gap-1">
        <h2 id="programadores-titulo" className="section-title">
          Para programadores
        </h2>
        <p className="max-w-2xl text-sm text-muted-foreground">
          Chaves de API e webhooks, só para quem tem um sistema próprio.
        </p>
        {summary === null ? null : <p className="text-sm font-medium">{summary}</p>}
      </div>
    </div>
  );
}

/**
 * API keys and webhooks in one card a lay reseller can leave closed: the heading says what it is
 * and where things stand; "Mostrar" opens the documentation and one card per tool. It starts open
 * when the account already uses a key or a webhook.
 */
export function DeveloperArea({ children }: { children: ReactNode }) {
  const { line, inUse } = useDeveloperSummary();
  const [choice, setChoice] = useState<boolean | null>(null);
  const open = choice ?? inUse;
  return (
    <section
      aria-labelledby="programadores-titulo"
      className="motion-rise surface-card grid [--enter-delay:80ms] scroll-mt-28 gap-5 rounded-3xl bg-card p-5 sm:p-7"
    >
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <DeveloperAreaHeading summary={line} />
        <Button
          type="button"
          variant="secondary"
          className="shrink-0"
          aria-expanded={open}
          aria-controls="programadores-conteudo"
          onClick={() => setChoice(!open)}
        >
          {open ? "Ocultar" : "Mostrar"}
          <Icon
            icon={AltArrowDownIcon}
            data-icon="inline-end"
            aria-hidden="true"
            className={cn("transition-transform duration-200", open && "rotate-180")}
          />
        </Button>
      </div>
      {open ? (
        <div id="programadores-conteudo" className="motion-rise grid gap-4">
          <DocumentationLinks />
          {children}
        </div>
      ) : null}
    </section>
  );
}

interface DeveloperCardProps {
  id: string;
  title: string;
  description: string;
  icon: IconData;
  /** Main action of the card, shown beside its title (e.g. "Nova chave"). */
  action?: ReactNode;
  children: ReactNode;
}

/** One developer tool: a header with its action, then its list running edge to edge. */
export function DeveloperCard({
  id,
  title,
  description,
  icon,
  action,
  children,
}: DeveloperCardProps) {
  const headingId = `${id}-titulo`;
  return (
    <section
      id={id}
      aria-labelledby={headingId}
      className="scroll-mt-28 overflow-hidden rounded-2xl bg-muted/40"
    >
      <div className="flex flex-col gap-3 border-b border-border px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
        <div className="flex min-w-0 items-start gap-3">
          <Icon
            icon={icon}
            aria-hidden="true"
            className="mt-0.5 size-5 flex-none text-muted-foreground"
          />
          <div className="grid min-w-0 gap-0.5">
            <h3 id={headingId} className="text-subhead font-semibold">
              {title}
            </h3>
            <p className="max-w-2xl text-sm text-muted-foreground">{description}</p>
          </div>
        </div>
        {action === undefined ? null : <div className="shrink-0">{action}</div>}
      </div>
      {children}
    </section>
  );
}

/** A developer card with nothing in it yet: what is missing and the one button that adds it. */
export function DeveloperCardEmpty({ text, action }: { text: string; action: ReactNode }) {
  return (
    <div className="flex flex-col items-start gap-3 px-5 py-6 sm:flex-row sm:items-center sm:justify-between sm:px-6">
      <p className="text-sm text-muted-foreground">{text}</p>
      {action}
    </div>
  );
}

/** A developer list while it loads: rows in their own shape (name, details, chips, action). */
export function DeveloperRowsSkeleton({ label }: { label: string }) {
  return (
    <output className="block divide-y divide-border" aria-busy="true" aria-label={label}>
      {Array.from({ length: 2 }, (_, index) => (
        <div
          key={index}
          className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-start sm:justify-between sm:px-6"
        >
          <div className="grid w-full gap-2.5">
            <Skeleton className="h-4 w-40" />
            <Skeleton className="h-3.5 w-64 max-w-full" />
            <div className="flex gap-1.5">
              <Skeleton className="h-5 w-20 rounded-full" />
              <Skeleton className="h-5 w-24 rounded-full" />
            </div>
          </div>
          <Skeleton className="h-8 w-24 shrink-0 rounded-xl" />
        </div>
      ))}
    </output>
  );
}

/** Loading and error states inside a developer card keep its padding. */
export function DeveloperCardBody({ children }: { children: ReactNode }) {
  return <div className="px-5 py-5 sm:px-6">{children}</div>;
}
