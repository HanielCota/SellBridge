import { hasStaffPermission } from "@sellbridge/shared/staff-access";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, redirect } from "@tanstack/react-router";
import { useState } from "react";
import { AdminPage, AdminPanel } from "@/components/admin-console";
import { CreateMcpKeyDialog } from "@/components/admin-claude/create-mcp-key-dialog";
import { McpKeyList } from "@/components/admin-claude/mcp-key-list";
import { RevokeMcpKeyDialog } from "@/components/admin-claude/revoke-mcp-key-dialog";
import { EmptyState } from "@/components/feedback/empty-state";
import { ErrorState } from "@/components/feedback/error-state";
import { Icon } from "@/components/icons/icon";
import { AddIcon, KeyIcon } from "@/components/icons/solar";
import { CodeSnippet } from "@/components/integrations/secret-field";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { MCP_KEY_VALIDITY_DAYS } from "@/features/admin-mcp/mcp-keys";
import { mcpKeysQueryOptions } from "@/features/admin-mcp/mcp-keys.queries";
import { errorMessage } from "@/lib/errors";
import { prefetchOnServer } from "@/lib/prefetch";

export const Route = createFileRoute("/_app/admin/claude")({
  // The same rule as the keys' server functions: roles without `audit.view` never see the page.
  beforeLoad: ({ context }) => {
    if (!hasStaffPermission(context.session.user.role, "audit.view")) {
      throw redirect({ to: "/admin/chamados" });
    }
  },
  loader: ({ context }) => prefetchOnServer(context.queryClient, mcpKeysQueryOptions()),
  head: () => ({ meta: [{ title: "Conectar ao Claude (equipe) | SellBridge" }] }),
  component: ClaudeConnectorPage,
});

const CLAUDE_CODE_KEY_PLACEHOLDER = "COLE_A_CHAVE_AQUI";

function claudeCodeCommand(connectorUrl: string): string {
  return `claude mcp add --transport http sellbridge ${connectorUrl} --header "Authorization: Bearer ${CLAUDE_CODE_KEY_PLACEHOLDER}"`;
}

function ConnectSteps({ connectorUrl }: { connectorUrl: string }) {
  return (
    <div className="grid gap-5 px-5 py-4">
      <ol className="list-decimal space-y-2 pl-5 text-sm leading-relaxed">
        <li>
          Clique em <strong>Criar chave</strong> e copie o endereço e a chave que aparecerem.
        </li>
        <li>
          No Claude (site ou aplicativo), abra <strong>Configurações › Conectores</strong> e clique
          em <strong>Adicionar conector personalizado</strong>. Cole o endereço, escolha{" "}
          <strong>API key</strong> como forma de entrar, deixe{" "}
          <strong>Authorization: Bearer</strong> e cole a chave.
        </li>
        <li>
          Pergunte, por exemplo: “Quais problemas estão abertos no SellBridge hoje?” ou “Quanto o
          SellBridge recebeu este mês?”. O Claude só lê; nada muda no site.
        </li>
      </ol>
      <CodeSnippet
        id="mcp-claude-code"
        title="No Claude Code, o mesmo em um comando"
        code={claudeCodeCommand(connectorUrl)}
        copyLabel="Copiar comando"
        wrap
      />
    </div>
  );
}

function KeysContent({ onRevoke }: { onRevoke: (mcpKey: { id: string; name: string }) => void }) {
  const query = useQuery(mcpKeysQueryOptions());
  if (query.isPending) {
    return (
      <Skeleton className="m-5 h-24 rounded-2xl" aria-busy="true" aria-label="Carregando chaves" />
    );
  }
  if (query.isError) {
    return <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />;
  }
  if (query.data.keys.length === 0) {
    return (
      <EmptyState
        bare
        icon={KeyIcon}
        title="Nenhuma chave criada"
        description="Crie a primeira no botão Criar chave, no alto da página."
      />
    );
  }
  return (
    <McpKeyList
      mcpKeys={query.data.keys}
      onRevoke={(mcpKey) => onRevoke({ id: mcpKey.id, name: mcpKey.name })}
    />
  );
}

/**
 * The team's keys for the Claude connector (13/12/2026), its own menu item since it also reads the
 * logs and the site's totals (15/12/2026).
 */
function ClaudeConnectorPage() {
  const [isCreating, setIsCreating] = useState(false);
  const [pendingRevoke, setPendingRevoke] = useState<{ id: string; name: string } | null>(null);
  const connectorUrl = useQuery(mcpKeysQueryOptions()).data?.connectorUrl ?? "";
  return (
    <AdminPage
      title="Conectar ao Claude"
      description="Conecte o Claude para ele ler os problemas, os registros e os números do SellBridge, sem abrir o painel."
      actions={
        <Button onClick={() => setIsCreating(true)}>
          <Icon icon={AddIcon} aria-hidden="true" />
          Criar chave
        </Button>
      }
    >
      <AdminPanel title="Como conectar" label="Como conectar" flush>
        <ConnectSteps connectorUrl={connectorUrl} />
      </AdminPanel>
      <AdminPanel
        title="Chaves da equipe"
        description={`Cada chave vale por ${MCP_KEY_VALIDITY_DAYS} dias e para na hora se for revogada ou se quem a criou deixar de ser administrador.`}
        label="Chaves da equipe"
        flush
      >
        <KeysContent onRevoke={setPendingRevoke} />
      </AdminPanel>
      <CreateMcpKeyDialog
        open={isCreating}
        onOpenChange={setIsCreating}
        connectorUrl={connectorUrl}
      />
      <RevokeMcpKeyDialog mcpKey={pendingRevoke} onClose={() => setPendingRevoke(null)} />
    </AdminPage>
  );
}
