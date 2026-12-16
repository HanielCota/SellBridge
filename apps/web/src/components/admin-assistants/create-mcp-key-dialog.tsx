import { useForm } from "@tanstack/react-form";
import { useState } from "react";
import { toast } from "sonner";
import { FloatingTextField } from "@/components/form/floating-field";
import { fieldBindings, submitHandler } from "@/components/form/form-bindings";
import { FormErrorAlert, PendingSubmitButton } from "@/components/form/form-feedback";
import { OneTimeSecretWarning, SecretField } from "@/components/integrations/secret-field";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { createMcpKeyInputSchema, MCP_KEY_VALIDITY_DAYS } from "@/features/admin-mcp/mcp-keys";
import { useCreateMcpKey } from "@/features/admin-mcp/mcp-keys.queries";
import { errorMessage } from "@/lib/errors";

function McpKeyForm({
  onCreated,
  onCancel,
}: {
  onCreated: (secret: string) => void;
  onCancel: () => void;
}) {
  const mutation = useCreateMcpKey();
  const [submitError, setSubmitError] = useState<string | null>(null);
  const form = useForm({
    defaultValues: { name: "" },
    validators: { onSubmit: createMcpKeyInputSchema },
    onSubmit: async ({ value }) => {
      setSubmitError(null);
      try {
        const issued = await mutation.mutateAsync({ name: value.name.trim() });
        toast.success("Chave criada");
        onCreated(issued.secret);
      } catch (error) {
        setSubmitError(errorMessage(error));
      }
    },
  });
  return (
    <form noValidate className="grid gap-5" onSubmit={submitHandler(() => form.handleSubmit())}>
      <FormErrorAlert message={submitError} />
      <form.Field name="name">
        {(field) => (
          <FloatingTextField
            id="mcp-key-name"
            label="Nome da chave"
            maxLength={60}
            autoComplete="off"
            hint="Quem vai usar e onde, como “Claude do Guilherme no notebook”."
            {...fieldBindings(field)}
          />
        )}
      </form.Field>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancelar
        </Button>
        <form.Subscribe selector={(state) => state.isSubmitting}>
          {(isSubmitting) => (
            <PendingSubmitButton
              isPending={isSubmitting}
              idleLabel="Criar chave"
              pendingLabel="Criando…"
            />
          )}
        </form.Subscribe>
      </DialogFooter>
    </form>
  );
}

function McpKeyReveal({ secret, connectorUrl }: { secret: string; connectorUrl: string }) {
  return (
    <div className="grid min-w-0 gap-5">
      <OneTimeSecretWarning>
        Copie a chave agora e cole no seu assistente de IA. Por segurança, ela não será mostrada de
        novo.
      </OneTimeSecretWarning>
      <SecretField
        id="mcp-connector-url"
        label="Endereço do conector"
        value={connectorUrl}
        copyLabel="Copiar endereço"
      />
      <SecretField id="mcp-key-secret" label="Chave" value={secret} copyLabel="Copiar chave" />
    </div>
  );
}

/**
 * The name, then the key shown once. While the key is on screen, clicking outside does not close
 * the dialog, so it is never lost by accident.
 */
export function CreateMcpKeyDialog({
  open,
  onOpenChange,
  connectorUrl,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  connectorUrl: string;
}) {
  const [secret, setSecret] = useState<string | null>(null);
  function handleOpenChange(next: boolean) {
    if (!next) {
      setSecret(null);
    }
    onOpenChange(next);
  }
  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg"
        onInteractOutside={(event) => {
          if (secret !== null) {
            event.preventDefault();
          }
        }}
      >
        <DialogHeader>
          <DialogTitle>
            {secret === null ? "Nova chave de assistente de IA" : "Chave criada"}
          </DialogTitle>
          <DialogDescription>
            {secret === null
              ? `A chave deixa o assistente de IA ler os problemas, os registros e os números, sem mudar nada. Vale por ${MCP_KEY_VALIDITY_DAYS} dias e para na hora se você revogar.`
              : "Cole o endereço e a chave no seu assistente, seguindo os passos de Como conectar."}
          </DialogDescription>
        </DialogHeader>
        {secret === null ? (
          <McpKeyForm onCreated={setSecret} onCancel={() => handleOpenChange(false)} />
        ) : (
          <>
            <McpKeyReveal secret={secret} connectorUrl={connectorUrl} />
            <DialogFooter>
              <Button type="button" onClick={() => handleOpenChange(false)}>
                Já colei a chave
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
