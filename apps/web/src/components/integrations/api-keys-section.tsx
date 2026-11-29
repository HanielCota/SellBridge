import { AddIcon, KeyIcon } from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { ErrorState } from "@/components/feedback/error-state";
import { ApiKeyList } from "@/components/integrations/api-key-list";
import { CreateApiKeyDialog } from "@/components/integrations/create-api-key-dialog";
import {
  DeveloperCard,
  DeveloperCardBody,
  DeveloperCardEmpty,
} from "@/components/integrations/integrations-layout";
import {
  type ApiKeyToRevoke,
  RevokeApiKeyDialog,
} from "@/components/integrations/revoke-api-key-dialog";
import {
  INTEGRATIONS_LOCKED_REASON,
  useIntegrationsLocked,
} from "@/components/integrations/integrations-lock";
import { Button } from "@/components/ui/button";
import { DisabledHint } from "@/components/ui/hint";
import { Skeleton } from "@/components/ui/skeleton";
import { apiKeysQueryOptions } from "@/features/public-api/api-keys.queries";
import { errorMessage } from "@/lib/errors";

function ApiKeysContent({
  onCreate,
  onRevoke,
}: {
  onCreate: () => void;
  onRevoke: (apiKey: ApiKeyToRevoke) => void;
}) {
  const query = useQuery(apiKeysQueryOptions());
  const locked = useIntegrationsLocked();
  if (query.isPending) {
    return (
      <DeveloperCardBody>
        <Skeleton className="h-24 rounded-2xl" aria-busy="true" aria-label="Carregando chaves" />
      </DeveloperCardBody>
    );
  }
  if (query.isError) {
    return (
      <DeveloperCardBody>
        <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />
      </DeveloperCardBody>
    );
  }
  if (query.data.length === 0) {
    return (
      <DeveloperCardEmpty
        text="Nenhuma chave criada ainda."
        action={
          <DisabledHint reason={locked ? INTEGRATIONS_LOCKED_REASON : undefined}>
            <Button variant="outline" disabled={locked} onClick={onCreate}>
              <Icon icon={AddIcon} aria-hidden="true" />
              Nova chave
            </Button>
          </DisabledHint>
        }
      />
    );
  }
  return (
    <ApiKeyList
      apiKeys={query.data}
      onRevoke={(apiKey) => onRevoke({ id: apiKey.id, name: apiKey.name })}
    />
  );
}

/** The organization's API keys: list, create (secret shown once) and revoke. */
export function ApiKeysSection() {
  const [isCreating, setIsCreating] = useState(false);
  const [pendingRevoke, setPendingRevoke] = useState<ApiKeyToRevoke | null>(null);
  const locked = useIntegrationsLocked();
  // With no key yet the empty line carries the button; a second one beside the title repeats it.
  const hasKeys = (useQuery(apiKeysQueryOptions()).data?.length ?? 0) > 0;
  return (
    <DeveloperCard
      id="chaves-de-api"
      title="Chaves de acesso (API)"
      description="Cada chave deixa um sistema seu ler os dados desta conta, só com as permissões que você marcar."
      icon={KeyIcon}
      action={
        hasKeys ? (
          <DisabledHint reason={locked ? INTEGRATIONS_LOCKED_REASON : undefined}>
            <Button
              variant="outline"
              size="sm"
              disabled={locked}
              onClick={() => setIsCreating(true)}
            >
              <Icon icon={AddIcon} aria-hidden="true" />
              Nova chave
            </Button>
          </DisabledHint>
        ) : undefined
      }
    >
      <ApiKeysContent onCreate={() => setIsCreating(true)} onRevoke={setPendingRevoke} />
      <CreateApiKeyDialog open={isCreating} onOpenChange={setIsCreating} />
      <RevokeApiKeyDialog apiKey={pendingRevoke} onClose={() => setPendingRevoke(null)} />
    </DeveloperCard>
  );
}
