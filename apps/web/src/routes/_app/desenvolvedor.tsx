import { AddIcon, Book2Icon, KeyIcon, SquareArrowRightUpIcon } from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, notFound } from "@tanstack/react-router";
import { useState } from "react";
import { CreateDeveloperKeyDialog } from "@/components/developer-api/create-developer-key-dialog";
import { DeveloperKeyList } from "@/components/developer-api/developer-key-list";
import {
  type DeveloperKeyToRevoke,
  RevokeDeveloperKeyDialog,
} from "@/components/developer-api/revoke-developer-key-dialog";
import { EmptyState } from "@/components/feedback/empty-state";
import { ErrorState } from "@/components/feedback/error-state";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { getDeveloperAccess } from "@/features/developer-api/developer-keys.functions";
import { developerKeysQueryOptions } from "@/features/developer-api/developer-keys.queries";
import { errorMessage } from "@/lib/errors";
import { prefetchOnServer } from "@/lib/prefetch";

/**
 * Hidden page for the SellBridge developers (decision of 25/11/2026): only listed developers see
 * its team-bar tab, and every account outside `DEVELOPER_EMAILS`, admins included, gets
 * "not found".
 */
export const Route = createFileRoute("/_app/desenvolvedor")({
  beforeLoad: async () => {
    const access = await getDeveloperAccess();
    if (!access.allowed) {
      throw notFound();
    }
    return { partnerScopes: access.partnerScopes };
  },
  loader: ({ context }) => prefetchOnServer(context.queryClient, developerKeysQueryOptions()),
  head: () => ({ meta: [{ title: "Chaves de desenvolvedor | SellBridge" }] }),
  component: DeveloperKeysPage,
});

/** Signed-in developers read it here; another project's AI reads `/openapi.json` with its key. */
const DEVELOPER_DOCS_URL = "/api/dev/v1/docs";

function DeveloperDocsLink() {
  return (
    <Button asChild variant="outline">
      <a href={DEVELOPER_DOCS_URL} target="_blank" rel="noreferrer">
        <Icon icon={Book2Icon} aria-hidden="true" />
        Manual da API
        <Icon icon={SquareArrowRightUpIcon} aria-hidden="true" />
        <span className="sr-only">(abre em nova aba)</span>
      </a>
    </Button>
  );
}

function DeveloperKeysContent({
  onCreate,
  onRevoke,
}: {
  onCreate: () => void;
  onRevoke: (developerKey: DeveloperKeyToRevoke) => void;
}) {
  const query = useQuery(developerKeysQueryOptions());
  if (query.isPending) {
    return (
      <Skeleton className="h-40 rounded-3xl" aria-busy="true" aria-label="Carregando chaves" />
    );
  }
  if (query.isError) {
    return <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />;
  }
  if (query.data.length === 0) {
    return (
      <EmptyState
        icon={KeyIcon}
        title="Nenhuma chave criada"
        description="Crie uma chave para outro projeto ler os dados do SellBridge de todas as organizações."
        action={
          <Button onClick={onCreate}>
            <Icon icon={AddIcon} aria-hidden="true" />
            Nova chave
          </Button>
        }
      />
    );
  }
  return (
    <DeveloperKeyList
      developerKeys={query.data}
      onRevoke={(developerKey) => onRevoke({ id: developerKey.id, name: developerKey.name })}
    />
  );
}

function DeveloperKeysPage() {
  const [isCreating, setIsCreating] = useState(false);
  const [pendingRevoke, setPendingRevoke] = useState<DeveloperKeyToRevoke | null>(null);
  const keyCount = useQuery(developerKeysQueryOptions()).data?.length ?? 0;
  const { partnerScopes } = Route.useRouteContext();
  return (
    <div className="mx-auto grid w-full max-w-3xl gap-6">
      <PageHeader
        title="Chaves de desenvolvedor"
        description="Cada chave só lê os dados marcados, de todas as organizações, e vence na data escolhida."
        actions={
          <>
            <DeveloperDocsLink />
            {/* With no keys yet, the empty state holds the only "Nova chave" button. */}
            {keyCount === 0 ? null : (
              <Button onClick={() => setIsCreating(true)}>
                <Icon icon={AddIcon} aria-hidden="true" />
                Nova chave
              </Button>
            )}
          </>
        }
      />
      <DeveloperKeysContent onCreate={() => setIsCreating(true)} onRevoke={setPendingRevoke} />
      <CreateDeveloperKeyDialog
        open={isCreating}
        onOpenChange={setIsCreating}
        showPartnerScopes={partnerScopes}
      />
      <RevokeDeveloperKeyDialog
        developerKey={pendingRevoke}
        onClose={() => setPendingRevoke(null)}
      />
    </div>
  );
}
