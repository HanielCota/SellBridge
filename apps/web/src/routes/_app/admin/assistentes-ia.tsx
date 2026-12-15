import { hasStaffPermission } from "@sellbridge/shared/staff-access";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, redirect } from "@tanstack/react-router";
import { type ReactNode, useState } from "react";
import { AdminPage, AdminPanel } from "@/components/admin-console";
import { CreateMcpKeyDialog } from "@/components/admin-assistants/create-mcp-key-dialog";
import { McpKeyList } from "@/components/admin-assistants/mcp-key-list";
import { RevokeMcpKeyDialog } from "@/components/admin-assistants/revoke-mcp-key-dialog";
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

export const Route = createFileRoute("/_app/admin/assistentes-ia")({
  // The same rule as the keys' server functions: roles without `audit.view` never see the page.
  beforeLoad: ({ context }) => {
    if (!hasStaffPermission(context.session.user.role, "audit.view")) {
      throw redirect({ to: "/admin/chamados" });
    }
  },
  loader: ({ context }) => prefetchOnServer(context.queryClient, mcpKeysQueryOptions()),
  head: () => ({ meta: [{ title: "Conectar assistentes de IA (equipe) | SellBridge" }] }),
  component: AssistantsConnectorPage,
});

const KEY_PLACEHOLDER = "COLE_A_CHAVE_AQUI";

function claudeCodeCommand(connectorUrl: string): string {
  return `claude mcp add --transport http sellbridge ${connectorUrl} --header "Authorization: Bearer ${KEY_PLACEHOLDER}"`;
}

function codexConfig(connectorUrl: string): string {
  return [
    "[mcp_servers.sellbridge]",
    `url = "${connectorUrl}"`,
    `http_headers = { "Authorization" = "Bearer ${KEY_PLACEHOLDER}" }`,
  ].join("\n");
}

function geminiCliCommand(connectorUrl: string): string {
  return `gemini mcp add --transport http --header "Authorization: Bearer ${KEY_PLACEHOLDER}" sellbridge ${connectorUrl}`;
}

function AssistantSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="grid gap-3 border-t border-border pt-4 first:border-t-0 first:pt-0">
      <h3 className="text-base font-semibold">{title}</h3>
      {children}
    </section>
  );
}

function ClaudeAppSteps() {
  return (
    <AssistantSection title="Claude (site e aplicativo)">
      <ol className="list-decimal space-y-2 pl-5">
        <li>
          Abra <strong>Configurações › Conectores</strong> e clique em{" "}
          <strong>Adicionar conector personalizado</strong>. Nos planos Team e Enterprise, quem
          adiciona é o dono da organização.
        </li>
        <li>
          Cole o endereço, escolha <strong>API key</strong> como forma de entrar, deixe{" "}
          <strong>Authorization: Bearer</strong> e cole só a chave.
        </li>
        <li>
          Para trocar a chave depois, remova o conector e adicione de novo: o Claude não deixa
          editar a chave.
        </li>
      </ol>
    </AssistantSection>
  );
}

/** Steps checked on 15/12/2026 against each vendor's documentation for remote MCP servers. */
function ConnectSteps({ connectorUrl }: { connectorUrl: string }) {
  return (
    <div className="grid gap-5 px-5 py-4 text-sm leading-relaxed">
      <p>
        Primeiro clique em <strong>Criar chave</strong> e copie o endereço e a chave. Depois siga os
        passos do seu assistente e troque <strong>{KEY_PLACEHOLDER}</strong> pela chave. Ele só lê;
        nada muda no site.
      </p>
      <ClaudeAppSteps />
      <AssistantSection title="Claude Code">
        <CodeSnippet
          id="mcp-claude-code"
          title="Rode no terminal"
          code={claudeCodeCommand(connectorUrl)}
          copyLabel="Copiar comando"
          wrap
        />
      </AssistantSection>
      <AssistantSection title="Codex (OpenAI)">
        <p>
          Abra o arquivo <strong>config.toml</strong>, na pasta <strong>.codex</strong> do seu
          usuário, e cole no fim dele.
        </p>
        <CodeSnippet
          id="mcp-codex"
          title="Configuração"
          code={codexConfig(connectorUrl)}
          copyLabel="Copiar configuração"
          wrap
        />
      </AssistantSection>
      <AssistantSection title="Gemini CLI (Google)">
        <CodeSnippet
          id="mcp-gemini-cli"
          title="Rode no terminal"
          code={geminiCliCommand(connectorUrl)}
          copyLabel="Copiar comando"
          wrap
        />
      </AssistantSection>
      <AssistantSection title="ChatGPT e aplicativo do Gemini">
        <p>
          Ainda não dá para conectar com chave. O ChatGPT só aceita conectores com login próprio ou
          sem login, e o aplicativo do Gemini não oferece onde colar uma chave. Use o Codex ou o
          Gemini CLI.
        </p>
      </AssistantSection>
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
 * The team's keys for its AI assistants (Claude since 13/12/2026; Codex and Gemini since 15/12/2026).
 * They read the problems, the logs and the site's totals.
 */
function AssistantsConnectorPage() {
  const [isCreating, setIsCreating] = useState(false);
  const [pendingRevoke, setPendingRevoke] = useState<{ id: string; name: string } | null>(null);
  const connectorUrl = useQuery(mcpKeysQueryOptions()).data?.connectorUrl ?? "";
  return (
    <AdminPage
      title="Conectar assistentes de IA"
      description="Conecte o assistente de IA da equipe (Claude, Codex ou Gemini) para ele ler os problemas, os registros e os números do SellBridge, sem abrir o painel."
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
