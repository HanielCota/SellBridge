import { Button } from "@/components/ui/button";

export type PdfState = { kind: "building" } | { kind: "ready"; url: string } | { kind: "failed" };

/**
 * The PDF's place in the result: building, a button to save it again, or, when it could not be
 * built, why and a button to try again, right where the file was expected.
 */
export function LabelPdfControl({
  state,
  onSave,
  onRetry,
}: {
  state: PdfState;
  onSave: () => void;
  onRetry: () => void;
}) {
  if (state.kind === "building") {
    return (
      <Button size="sm" disabled>
        Montando o arquivo das etiquetas…
      </Button>
    );
  }
  if (state.kind === "failed") {
    return (
      <span className="flex flex-wrap items-center gap-2">
        <span className="text-subhead text-destructive" role="alert">
          Não foi possível montar o arquivo das etiquetas.
        </span>
        <Button size="sm" onClick={onRetry}>
          Tentar montar de novo
        </Button>
      </span>
    );
  }
  return (
    <Button size="sm" variant="outline" onClick={onSave}>
      Baixar o arquivo de novo
    </Button>
  );
}
