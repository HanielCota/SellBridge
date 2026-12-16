import { SmartDate } from "@/components/data/smart-date";
import { type StatusTone, ToneStatus } from "@/components/data/tone-status";
import { Button } from "@/components/ui/button";
import {
  MCP_KEY_STATUS_LABELS,
  type McpKeyStatus,
  type McpKeyView,
} from "@/features/admin-mcp/mcp-keys";
import { cn } from "@/lib/utils";

const STATUS_TONES: Record<McpKeyStatus, StatusTone> = {
  active: "success",
  revoked: "muted",
  expired: "warning",
};

function KeyDates({ mcpKey }: { mcpKey: McpKeyView }) {
  const { createdAt, lastUsedAt, expiresAt, revokedAt } = mcpKey;
  return (
    <dl className="flex flex-wrap gap-x-5 gap-y-1 text-footnote text-muted-foreground">
      <div className="flex gap-1">
        <dt>Criada por</dt>
        <dd>{mcpKey.createdByName}</dd>
      </div>
      <div className="flex gap-1">
        <dt>em</dt>
        <dd>
          <SmartDate date={createdAt} />
        </dd>
      </div>
      <div className="flex gap-1">
        <dt>Último uso</dt>
        <dd>{lastUsedAt === null ? "nunca usada" : <SmartDate date={lastUsedAt} />}</dd>
      </div>
      {revokedAt === null ? (
        <div className="flex gap-1">
          <dt>{mcpKey.status === "expired" ? "Venceu" : "Vence"}</dt>
          <dd>
            <SmartDate date={expiresAt} />
          </dd>
        </div>
      ) : (
        <div className="flex gap-1">
          <dt>Revogada</dt>
          <dd>
            <SmartDate date={revokedAt} />
          </dd>
        </div>
      )}
    </dl>
  );
}

function McpKeyRow({
  mcpKey,
  onRevoke,
}: {
  mcpKey: McpKeyView;
  onRevoke: (mcpKey: McpKeyView) => void;
}) {
  const { status } = mcpKey;
  return (
    <li
      aria-label={mcpKey.name}
      className={cn(
        "flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-start sm:justify-between",
        status !== "active" && "opacity-70",
      )}
    >
      <div className="grid min-w-0 gap-2">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h3 className="truncate text-sm font-semibold">{mcpKey.name}</h3>
          <ToneStatus tone={STATUS_TONES[status]} label={MCP_KEY_STATUS_LABELS[status]} />
        </div>
        <code className="text-footnote text-muted-foreground">{mcpKey.prefix}…</code>
        <KeyDates mcpKey={mcpKey} />
      </div>
      {status === "active" ? (
        <Button
          variant="destructive"
          size="sm"
          className="self-start"
          aria-label={`Revogar a chave ${mcpKey.name}`}
          onClick={() => onRevoke(mcpKey)}
        >
          Revogar
        </Button>
      ) : null}
    </li>
  );
}

/** Every admin's Claude keys, newest first; revoked and expired ones stay for the record. */
export function McpKeyList({
  mcpKeys,
  onRevoke,
}: {
  mcpKeys: readonly McpKeyView[];
  onRevoke: (mcpKey: McpKeyView) => void;
}) {
  return (
    <ul className="divide-y divide-border">
      {mcpKeys.map((mcpKey) => (
        <McpKeyRow key={mcpKey.id} mcpKey={mcpKey} onRevoke={onRevoke} />
      ))}
    </ul>
  );
}
