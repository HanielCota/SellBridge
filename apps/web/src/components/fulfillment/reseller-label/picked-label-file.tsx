import { CheckCircleIcon } from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";
import { Button } from "@/components/ui/button";
import type { PickedLabel } from "@/features/fulfillment/picked-label";

/** The file about to go to the supplier, with a link to look at it first. */
export function PickedLabelFile({ label }: { label: PickedLabel }) {
  return (
    <div className="flex items-start gap-3 rounded-2xl bg-muted p-3 text-sm">
      <Icon icon={CheckCircleIcon} className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
      <div className="min-w-0 space-y-1">
        <p className="font-medium break-words">{label.fileName}</p>
        {label.format === "pdf" ? (
          <>
            <p>Confira se é a etiqueta desta venda antes de enviar.</p>
            <LabelPreviewButton file={label.file} />
          </>
        ) : (
          <p>
            Etiqueta para impressora térmica Zebra. Se o fornecedor usa impressora comum, envie em
            PDF.
          </p>
        )}
      </div>
    </div>
  );
}

/** Long enough for the new tab to read the file. */
const PREVIEW_LIFETIME_IN_MS = 60_000;

/** Opens the file from this browser, in a new tab: nothing was sent yet. */
function openPreview(file: Blob): void {
  const url = URL.createObjectURL(file);
  window.open(url, "_blank", "noopener");
  setTimeout(() => URL.revokeObjectURL(url), PREVIEW_LIFETIME_IN_MS);
}

function LabelPreviewButton({ file }: { file: Blob }) {
  return (
    <Button
      type="button"
      variant="link"
      className="h-auto min-h-11 px-0 underline"
      onClick={() => openPreview(file)}
    >
      Ver a etiqueta
    </Button>
  );
}
