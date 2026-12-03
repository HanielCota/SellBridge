import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { ErrorState } from "@/components/feedback/error-state";
import { ResellerBlingForm } from "@/components/integrations/reseller-bling-form";
import { TonePill } from "@/components/data/tone-status";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  RESELLER_BLING_OUTCOME_MESSAGES,
  type ResellerBlingOutcome,
} from "@/features/reseller-bling/reseller-bling-connection";
import { disconnectResellerBlingFn } from "@/features/reseller-bling/reseller-bling.functions";
import {
  RESELLER_BLING_QUERY_KEY,
  resellerBlingQueryOptions,
} from "@/features/reseller-bling/reseller-bling.queries";
import type { ResellerBlingStatus } from "@/features/reseller-bling/reseller-bling.server";
import { blingSummary } from "@/features/integrations/integration-summary";
import { errorMessage } from "@/lib/errors";
import { useTabProfileLink } from "@/lib/tab-profile";
import { cn } from "@/lib/utils";

const CONNECT_PATH = "/api/integracoes/bling/revenda";

function OutcomeNotice({ outcome }: { outcome: ResellerBlingOutcome }) {
  const message = RESELLER_BLING_OUTCOME_MESSAGES[outcome];
  return (
    <p
      role={message.ok ? "status" : "alert"}
      className={cn(
        "rounded-2xl px-4 py-3 text-sm font-medium",
        message.ok
          ? "bg-emerald-500/14 text-emerald-800 dark:text-emerald-300"
          : "bg-destructive/10 text-destructive",
      )}
    >
      {message.text}
    </p>
  );
}

interface SetupStep {
  readonly title: string;
  readonly detail: string;
}

const CONNECT_STEPS: readonly SetupStep[] = [
  { title: "Conecte o seu Bling", detail: "Você entra no Bling e autoriza o SellBridge." },
  { title: "Confira a natureza e os pagamentos", detail: "Já sugerimos a venda à ordem." },
  { title: "A nota sai sozinha", detail: "A cada venda, no nome da sua empresa, sem XML." },
];

const COMPANY_STEPS: readonly SetupStep[] = [
  { title: "Cadastre o CNPJ", detail: "A nota de venda sai no nome da sua empresa." },
  ...CONNECT_STEPS,
];

/** What happens from here to notes issued alone, numbered so the reseller sees the way. */
function SetupSteps({ steps }: { steps: readonly SetupStep[] }) {
  return (
    <ol
      aria-label="Como funciona"
      className="motion-list grid gap-3 [--enter-delay:120ms] sm:grid-cols-[repeat(auto-fit,minmax(12rem,1fr))]"
    >
      {steps.map((step, index) => (
        <li key={step.title} className="flex items-start gap-3 rounded-2xl bg-muted/60 p-4">
          <span
            aria-hidden="true"
            className="grid size-6 flex-none place-items-center rounded-full bg-card text-footnote font-semibold tabular-nums"
          >
            {index + 1}
          </span>
          <span className="grid gap-0.5">
            <span className="text-sm font-medium">{step.title}</span>
            <span className="text-footnote text-muted-foreground">{step.detail}</span>
          </span>
        </li>
      ))}
    </ol>
  );
}

function ConnectStep({ expired }: { expired: boolean }) {
  const withProfile = useTabProfileLink();
  return (
    <div className="grid gap-5">
      {expired ? (
        <p className="text-sm text-muted-foreground">
          O Bling pediu para conectar de novo. Enquanto isso, as notas novas esperam o arquivo da
          nota (XML) enviado por você.
        </p>
      ) : (
        <SetupSteps steps={CONNECT_STEPS} />
      )}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Button asChild>
          <a href={withProfile(CONNECT_PATH)}>
            {expired ? "Conectar meu Bling de novo" : "Conectar meu Bling"}
          </a>
        </Button>
        <span className="text-sm text-muted-foreground">Leva 1 minuto.</span>
      </div>
    </div>
  );
}

function Disconnect() {
  const queryClient = useQueryClient();
  const [asking, setAsking] = useState(false);
  const disconnect = useMutation({
    mutationFn: async () => await disconnectResellerBlingFn(),
    onSuccess: async () => queryClient.invalidateQueries({ queryKey: RESELLER_BLING_QUERY_KEY }),
  });
  if (!asking) {
    return (
      <Button type="button" variant="ghost" className="w-fit" onClick={() => setAsking(true)}>
        Desconectar o Bling
      </Button>
    );
  }
  return (
    <div className="grid gap-2 rounded-2xl bg-muted/60 p-4">
      <p className="text-sm">
        As notas de venda novas voltam a esperar o XML enviado por você. As que o Bling já emitiu
        continuam valendo.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="destructive"
          disabled={disconnect.isPending}
          onClick={() => disconnect.mutate()}
        >
          {disconnect.isPending ? "Desconectando…" : "Desconectar"}
        </Button>
        <Button type="button" variant="outline" onClick={() => setAsking(false)}>
          Manter conectado
        </Button>
      </div>
      {disconnect.error === null ? null : (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(disconnect.error)}
        </p>
      )}
    </div>
  );
}

/** Without a CNPJ there is no company note: the one way out is the details step, then back here. */
function CompanyNeededStep() {
  return (
    <div className="grid gap-5">
      <SetupSteps steps={COMPANY_STEPS} />
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Button asChild>
          <Link
            to="/onboarding"
            search={{ step: "details", flow: "setup", redirect: "/integracoes" }}
          >
            Cadastrar CNPJ
          </Link>
        </Button>
        <span className="text-sm text-muted-foreground">Depois você volta para cá.</span>
      </div>
    </div>
  );
}

function ResellerBlingContent() {
  const query = useQuery(resellerBlingQueryOptions());
  if (query.isPending) {
    return (
      <output
        className="grid gap-3 sm:grid-cols-[repeat(auto-fit,minmax(12rem,1fr))]"
        aria-busy="true"
        aria-label="Carregando o Bling"
      >
        {Array.from({ length: 4 }, (_, index) => (
          <div key={index} className="flex items-start gap-3 rounded-2xl bg-muted/60 p-4">
            <Skeleton className="size-6 shrink-0 rounded-full" />
            <div className="grid w-full gap-1.5">
              <Skeleton className="h-4 w-28" />
              <Skeleton className="h-3.5 w-full" />
            </div>
          </div>
        ))}
      </output>
    );
  }
  if (query.isError) {
    return <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />;
  }
  const view = query.data;
  if (view.status === "not_company") return <CompanyNeededStep />;
  if (view.status === "not_connected" || view.status === "expired") {
    return <ConnectStep expired={view.status === "expired"} />;
  }
  return (
    <div className="grid gap-6">
      <ResellerBlingForm view={view} />
      <div className="border-t border-border pt-4">
        <Disconnect />
      </div>
    </div>
  );
}

function BlingHeading({ status }: { status: ResellerBlingStatus | undefined }) {
  const summary = status === undefined || status === "unavailable" ? null : blingSummary(status);
  return (
    <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
      <div className="flex items-start gap-4">
        <img
          src="/integrations/bling.png"
          alt=""
          width={192}
          height={192}
          draggable={false}
          className="size-12 flex-none rounded-2xl"
        />
        <div className="grid min-w-0 gap-1">
          <p className="section-label">ERP · Nota fiscal</p>
          <h2 id="bling-titulo" className="section-title">
            Bling
          </h2>
          <p className="max-w-2xl text-sm text-muted-foreground">
            Quando você vende, a nota para o comprador sai no nome da sua empresa. Com o Bling
            conectado, ela sai sozinha, sem você enviar arquivo.
          </p>
        </div>
      </div>
      {summary === null ? null : (
        <div className="shrink-0 sm:pt-1">
          <TonePill tone={summary.tone} label={summary.label} />
        </div>
      )}
    </div>
  );
}

/**
 * The reseller selling as a company connects its own Bling, which then issues the sale note of
 * venda à ordem; the card says where it stands and offers the one step that moves it forward.
 */
export function ResellerBlingSection({ outcome }: { outcome: ResellerBlingOutcome | undefined }) {
  const query = useQuery(resellerBlingQueryOptions());
  const status = query.data?.status;
  if (status === "unavailable") {
    return null;
  }
  return (
    <section
      id="bling"
      aria-labelledby="bling-titulo"
      className="motion-rise surface-card grid scroll-mt-28 gap-6 rounded-3xl bg-card p-5 sm:p-7"
    >
      <BlingHeading status={status} />
      {outcome === undefined ? null : <OutcomeNotice outcome={outcome} />}
      <ResellerBlingContent />
    </section>
  );
}
