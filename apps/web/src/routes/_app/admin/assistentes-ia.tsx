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
  return `claude mcp add --transport http --scope user sellbridge ${connectorUrl} --header "Authorization: Bearer ${KEY_PLACEHOLDER}"`;
}

function codexConfig(connectorUrl: string): string {
  return [
    "[mcp_servers.sellbridge]",
    `url = "${connectorUrl}"`,
    `http_headers = { "Authorization" = "Bearer ${KEY_PLACEHOLDER}" }`,
  ].join("\n");
}

function geminiCliCommand(connectorUrl: string): string {
  return `gemini mcp add --transport http --scope user --header "Authorization: Bearer ${KEY_PLACEHOLDER}" sellbridge ${connectorUrl}`;
}

function AssistantSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="grid gap-3 border-t border-border pt-5 first:border-t-0 first:pt-0">
      <h3 className="text-base font-semibold">{title}</h3>
      {children}
    </section>
  );
}

function Command({ children }: { children: ReactNode }) {
  return (
    <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-[0.8125rem]">{children}</code>
  );
}

function ClaudeCodeSteps({ connectorUrl }: { connectorUrl: string }) {
  return (
    <AssistantSection title="Claude Code (o jeito mais simples)">
      <p>
        Rode este comando no terminal. O trecho <Command>--scope user</Command> deixa o conector
        disponível em todas as suas pastas.
      </p>
      <CodeSnippet
        id="mcp-claude-code"
        title="Rode no terminal"
        code={claudeCodeCommand(connectorUrl)}
        copyLabel="Copiar comando"
        wrap
      />
      <ul className="list-disc space-y-1 pl-5">
        <li>
          <strong>Conferir:</strong> rode <Command>claude mcp list</Command> e procure{" "}
          <strong>sellbridge</strong> com <strong>Connected</strong>. Dentro do Claude Code, digite{" "}
          <Command>/mcp</Command>.
        </li>
        <li>
          <strong>Remover:</strong> <Command>claude mcp remove sellbridge --scope user</Command>.
        </li>
      </ul>
    </AssistantSection>
  );
}

function ClaudeAppSteps() {
  return (
    <AssistantSection title="Claude no site ou no aplicativo">
      <ol className="list-decimal space-y-2 pl-5">
        <li>
          Nos planos Team e Enterprise, quem tem permissão na organização adiciona o conector em{" "}
          <strong>Organization settings › Connectors</strong>. Em uma conta pessoal, abra{" "}
          <strong>Configurações › Conectores</strong> e escolha adicionar um conector personalizado.
        </li>
        <li>Cole o endereço do conector.</li>
        <li>
          Se aparecer a opção <strong>API key</strong>, escolha{" "}
          <Command>Authorization: Bearer</Command> em <strong>Send as</strong> e cole só a chave. Se
          a opção for <strong>No sign-in</strong> (sem login), adicione em{" "}
          <strong>Request headers</strong> o cabeçalho <Command>Authorization</Command> com o valor{" "}
          <Command>Bearer {KEY_PLACEHOLDER}</Command>, substituindo o texto pela chave.
        </li>
        <li>
          Para trocar a chave, crie a nova no SellBridge, atualize o conector e revogue a antiga.
        </li>
      </ol>
    </AssistantSection>
  );
}

function CodexSteps({ connectorUrl }: { connectorUrl: string }) {
  return (
    <AssistantSection title="Codex (OpenAI)">
      <p>
        Abra o arquivo <strong>config.toml</strong>, na pasta <strong>.codex</strong> do seu
        usuário, e cole no fim dele. Feche e abra o Codex de novo.
      </p>
      <CodeSnippet
        id="mcp-codex"
        title="Configuração"
        code={codexConfig(connectorUrl)}
        copyLabel="Copiar configuração"
        wrap
      />
      <ul className="list-disc space-y-1 pl-5">
        <li>
          <strong>Conferir:</strong> rode <Command>codex mcp list</Command>.
        </li>
        <li>
          <strong>Remover:</strong> apague essas três linhas do <strong>config.toml</strong>.
        </li>
      </ul>
    </AssistantSection>
  );
}

function GeminiSteps({ connectorUrl }: { connectorUrl: string }) {
  return (
    <AssistantSection title="Gemini CLI (Google)">
      <CodeSnippet
        id="mcp-gemini-cli"
        title="Rode no terminal"
        code={geminiCliCommand(connectorUrl)}
        copyLabel="Copiar comando"
        wrap
      />
      <ul className="list-disc space-y-1 pl-5">
        <li>
          <strong>Conferir:</strong> rode <Command>gemini mcp list</Command>.
        </li>
        <li>
          <strong>Remover:</strong> <Command>gemini mcp remove sellbridge --scope user</Command>.
        </li>
      </ul>
    </AssistantSection>
  );
}

/** Steps checked on 17/12/2026 against Anthropic's, OpenAI's and Google's documentation for remote MCP servers. */
function ConnectSteps({ connectorUrl }: { connectorUrl: string }) {
  return (
    <div className="grid gap-5 px-5 py-4 text-sm leading-relaxed">
      <p>
        Primeiro clique em <strong>Criar chave</strong> e copie o endereço e a chave. Depois siga os
        passos do seu assistente e troque <strong>{KEY_PLACEHOLDER}</strong> pela chave. Ele só lê;
        nada muda no site.
      </p>
      <p className="rounded-xl border border-border bg-muted/40 px-4 py-3">
        <strong>Cuidado com a chave.</strong> Se você colar a chave em um comando ou arquivo de
        configuração, ela pode ficar em texto comum no computador ou no histórico do terminal. Se a
        chave for exposta, revogue-a na lista abaixo.
      </p>
      <ClaudeCodeSteps connectorUrl={connectorUrl} />
      <ClaudeAppSteps />
      <CodexSteps connectorUrl={connectorUrl} />
      <GeminiSteps connectorUrl={connectorUrl} />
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
