import { Link } from "@tanstack/react-router";
import { AdminFacts, AdminStatus, type AdminFact } from "@/components/admin-console";
import { MarketplaceMark } from "@/components/stores/marketplace-mark";
import {
  ORDER_NOTICE_WINDOW_DAYS,
  PLATFORM_HEALTH_STATUS,
  PLATFORM_WINDOW_HOURS,
  type PlatformHealth,
  type PlatformMarketplace,
} from "@/features/admin/connections";
import { occurrencesLabel } from "@/features/admin-problems/problem-copy";
import { ConnectionMoment } from "./connections-moment";

export interface PlatformConnection {
  marketplace: PlatformMarketplace;
  label: string;
  configured: boolean;
  sandbox: boolean;
  health: PlatformHealth;
  /** Why the badge says what it says, one line. */
  healthReason: string;
  lastSuccessfulSyncAt: Date | null;
  lastNoticeAt: Date | null;
  activeStores: number;
  storesNeedingReconnect: number;
  recentOrders: { orders: number; withoutNotice: number };
  failureCount: number;
  topFailures: readonly { text: string; count: number; lastSeenAt: Date }[];
}

const count = new Intl.NumberFormat("pt-BR");

/** "a Shopee", "o Mercado Livre": the article each name takes in Portuguese. */
const ARTICLE: Readonly<Record<PlatformMarketplace, "a" | "o">> = {
  shopee: "a",
  mercado_livre: "o",
};

function ReconnectFact({ platform }: { platform: PlatformConnection }) {
  if (platform.storesNeedingReconnect === 0) {
    return <span>Nenhuma</span>;
  }
  return (
    <Link
      to="/admin/conexoes"
      search={{ marketplace: platform.marketplace, problems: true }}
      className="font-medium text-destructive underline underline-offset-2"
    >
      {count.format(platform.storesNeedingReconnect)} de {count.format(platform.activeStores)} (ver
      lojas)
    </Link>
  );
}

/** Sales of the window split by how they came in: a growing second number means notices fail. */
function RecentOrdersFact({ platform }: { platform: PlatformConnection }) {
  const { orders, withoutNotice } = platform.recentOrders;
  if (orders === 0) {
    return <span className="text-muted-foreground">Nenhuma venda</span>;
  }
  const byNotice = orders - withoutNotice;
  return (
    <span>
      {count.format(orders)} {orders === 1 ? "venda" : "vendas"}: {count.format(byNotice)} pelo
      aviso,{" "}
      <span
        className={withoutNotice > 0 ? "font-medium text-amber-700 dark:text-amber-400" : undefined}
      >
        {count.format(withoutNotice)} pela conferência automática
      </span>
    </span>
  );
}

function platformFacts(platform: PlatformConnection): AdminFact[] {
  return [
    {
      key: "environment",
      label: "Ambiente",
      value: platform.sandbox ? "Teste (sandbox)" : "Produção",
    },
    {
      key: "credentials",
      label: "Acesso do SellBridge",
      value: platform.configured ? (
        <AdminStatus tone="success" label="Configurado" />
      ) : (
        <AdminStatus tone="danger" label="Falta configurar" />
      ),
    },
    {
      key: "sync",
      label: "Última sincronização que deu certo",
      value: <ConnectionMoment date={platform.lastSuccessfulSyncAt} never="Ainda não houve" />,
    },
    {
      key: "notice",
      label: `Último aviso recebido d${ARTICLE[platform.marketplace]} ${platform.label}`,
      value: <ConnectionMoment date={platform.lastNoticeAt} never="Ainda não chegou" />,
    },
    {
      key: "orders",
      label: `Vendas nos últimos ${ORDER_NOTICE_WINDOW_DAYS} dias`,
      value: <RecentOrdersFact platform={platform} />,
    },
    {
      key: "reconnect",
      label: "Lojas que precisam reconectar",
      value: <ReconnectFact platform={platform} />,
    },
  ];
}

function FailureList({ platform }: { platform: PlatformConnection }) {
  if (platform.failureCount === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        Nenhuma falha nas últimas {PLATFORM_WINDOW_HOURS} horas.
      </p>
    );
  }
  return (
    <ul className="divide-y divide-border rounded-xl border border-border">
      {platform.topFailures.map((failure) => (
        <li key={failure.text} className="space-y-1 px-3 py-2.5">
          <p className="text-sm break-words">{failure.text}</p>
          <p className="text-footnote text-muted-foreground">
            {occurrencesLabel(failure.count)} · última:{" "}
            <ConnectionMoment date={failure.lastSeenAt} never="" />
          </p>
        </li>
      ))}
    </ul>
  );
}

/** SellBridge's own link with one marketplace: set up, getting through, and what is failing. */
export function PlatformConnectionCard({ platform }: { platform: PlatformConnection }) {
  const status = PLATFORM_HEALTH_STATUS[platform.health];
  const headingId = `platform-${platform.marketplace}`;
  return (
    <section aria-labelledby={headingId} className="admin-panel surface-card space-y-4 p-4 sm:p-5">
      <header className="flex flex-wrap items-center gap-3">
        <MarketplaceMark marketplace={platform.marketplace} className="size-10 rounded-xl" />
        <h2 id={headingId} className="admin-panel-title min-w-0 flex-1">
          Conexão do SellBridge com {ARTICLE[platform.marketplace]} {platform.label}
        </h2>
        <AdminStatus tone={status.tone} label={status.label} />
        <p className="basis-full text-sm text-muted-foreground sm:ps-13">{platform.healthReason}</p>
      </header>
      <AdminFacts facts={platformFacts(platform)} columns={2} />
      <div className="space-y-2">
        <h3 className="text-sm font-medium">
          Falhas nas últimas {PLATFORM_WINDOW_HOURS} horas:{" "}
          <span className={platform.failureCount === 0 ? undefined : "text-destructive"}>
            {count.format(platform.failureCount)}
          </span>
        </h3>
        <FailureList platform={platform} />
      </div>
    </section>
  );
}
