import type { InvoiceModel } from "@sellbridge/shared/supplier-invoice";
import { useState } from "react";
import { toast } from "sonner";
import { TonePill } from "@/components/data/tone-status";
import {
  BlingInvoiceSwitch,
  EnableInvoicingDialog,
} from "@/components/supplier-panel/bling/bling-invoice-switch";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import type { BlingConnectionView } from "@/features/supplier-panel/bling/bling-overview";
import { useBlingActions, useBlingOverview } from "@/features/supplier-panel/bling/use-bling";
import { useDirectInvoiceChoice } from "@/features/supplier-panel/brand/use-invoice-model";
import { errorMessage } from "@/lib/errors";
import { formatAbsoluteTime } from "@/lib/relative-time";

const STATE_ID = "brand-invoice-state";

/** A note that has to go out but cannot: the venda à ordem Bling turned off before 04/12/2026. */
function TurnOnOnBehalfNotes({
  supplierId,
  connection,
}: {
  supplierId: string;
  connection: BlingConnectionView;
}) {
  const [confirming, setConfirming] = useState(false);
  const { setInvoicing } = useBlingActions(supplierId);
  return (
    <>
      <p className="text-sm">
        <TonePill tone="danger" label="Desligada" />{" "}
        <span className="text-muted-foreground">A etiqueta sai sem nota até você ligar.</span>
      </p>
      <Button
        type="button"
        className="justify-self-start"
        disabled={setInvoicing.isPending || !connection.fiscalReady}
        onClick={() => setConfirming(true)}
      >
        Ligar as notas pelo Bling
      </Button>
      <EnableInvoicingDialog
        open={confirming}
        onOpenChange={setConfirming}
        isPending={setInvoicing.isPending}
        invoiceModel="on_behalf"
        onConfirm={() =>
          setInvoicing.mutate(true, {
            onSuccess: () => {
              setConfirming(false);
              toast.success("Notas ligadas. Os próximos pedidos já saem com nota.");
            },
            onError: (error) => toast.error(errorMessage(error), { id: "action-error" }),
          })
        }
      />
    </>
  );
}

function OnBehalfState({
  supplierId,
  connection,
  saved,
}: {
  supplierId: string;
  connection: BlingConnectionView | null;
  saved: boolean;
}) {
  if (connection === null) {
    return (
      <p className="text-sm">
        <TonePill tone="danger" label="Falta conectar o Bling" />{" "}
        <span className="text-muted-foreground">Sem ele, a etiqueta sai sem nota.</span>
      </p>
    );
  }
  if (!saved) {
    return (
      <p className="text-sm">
        <TonePill tone="info" label="Liga ao salvar" />{" "}
        <span className="text-muted-foreground">
          Ao salvar, os pedidos novos passam a sair com as notas pelo seu Bling.
        </span>
      </p>
    );
  }
  if (connection.invoiceEnabledAt === null) {
    return <TurnOnOnBehalfNotes supplierId={supplierId} connection={connection} />;
  }
  const since = formatAbsoluteTime(new Date(connection.invoiceEnabledAt));
  return (
    <p className="text-sm">
      <TonePill tone="success" label={`Ligada desde ${since}`} />{" "}
      <span className="text-muted-foreground">
        Para parar, escolha “Direto para o cliente” e salve.
      </span>
    </p>
  );
}

/**
 * Venda à ordem has no switch: its notes go out through the supplier's Bling once the model is
 * saved, and stop only by choosing the direct note. This says where they stand.
 */
function OnBehalfInvoiceState(props: {
  supplierId: string;
  connection: BlingConnectionView | null;
  saved: boolean;
}) {
  return (
    <section aria-labelledby={STATE_ID} className="grid gap-2 border-t pt-4">
      <h3 id={STATE_ID} className="text-subhead font-medium">
        Notas pelo Bling
      </h3>
      <p className="text-sm text-muted-foreground">
        Na venda à ordem, a remessa e a venda para o revendedor saem pelo seu Bling, enviadas para a
        SEFAZ, em cada pedido novo.
      </p>
      <OnBehalfState {...props} />
    </section>
  );
}

/**
 * Suppliers from before 18/11/2026 read as the direct note without having chosen it. Nothing
 * changes by itself: the supplier either picks venda à ordem above or keeps the direct note.
 */
function ConfirmDirectInvoice({ onKeep, isPending }: { onKeep: () => void; isPending: boolean }) {
  return (
    <Alert role="note">
      <AlertTitle>Confira como sai a sua nota</AlertTitle>
      <AlertDescription className="grid gap-3">
        <p>
          Hoje ela sai direto para o cliente. O combinado agora é a venda à ordem: o revendedor que
          vende como empresa emite a nota de venda, e você emite a remessa e a venda para ele. Fale
          com o seu contador e escolha acima. Se for manter, confirme aqui.
        </p>
        <Button
          type="button"
          variant="outline"
          className="justify-self-start"
          disabled={isPending}
          onClick={onKeep}
        >
          {isPending ? "Salvando…" : "Manter direto para o cliente"}
        </Button>
      </AlertDescription>
    </Alert>
  );
}

/**
 * Under "Como sai a nota": in venda à ordem, where its notes stand (no switch: choosing the model
 * is what turns them on); on the direct note, "Nota fiscal pelo Bling", and the request to confirm
 * the direct note for a supplier who never chose it.
 */
export function BrandInvoiceSwitch({
  supplierId,
  invoiceModel,
}: {
  supplierId: string;
  invoiceModel: InvoiceModel;
}) {
  const overview = useBlingOverview(supplierId);
  const choice = useDirectInvoiceChoice(supplierId);
  const connection = overview.data?.connection ?? null;
  if (invoiceModel === "on_behalf") {
    return (
      <OnBehalfInvoiceState
        supplierId={supplierId}
        connection={connection}
        saved={choice.savedModel === "on_behalf"}
      />
    );
  }
  const keepDirect = () =>
    choice.keep.mutate(undefined, {
      onSuccess: () => toast.success("Pronto: a sua nota continua saindo direto para o cliente."),
      onError: (error) => toast.error(errorMessage(error), { id: "action-error" }),
    });
  return (
    <>
      {choice.unconfirmed && choice.savedModel === "direct" ? (
        <ConfirmDirectInvoice onKeep={keepDirect} isPending={choice.keep.isPending} />
      ) : null}
      {connection === null ? null : (
        <BlingInvoiceSwitch
          supplierId={supplierId}
          connection={connection}
          invoiceModel={invoiceModel}
        />
      )}
    </>
  );
}
