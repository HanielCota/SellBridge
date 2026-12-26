import { useRef } from "react";
import { FileSendIcon } from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";
import { Button } from "@/components/ui/button";
import { LABEL_FILE_ACCEPT } from "@/features/fulfillment/label-file";

/** Opens the file picker for a shipping label and hands over the file chosen. */
export function LabelFileButton({
  id,
  label,
  primary = false,
  pendingLabel = null,
  describedBy,
  onFile,
}: {
  id?: string | undefined;
  label: string;
  primary?: boolean;
  /** What the button says while the file is being read; null when it is not. */
  pendingLabel?: string | null;
  /** The element with the problem of the last file, read with the button. */
  describedBy?: string | undefined;
  onFile: (file: File) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <Button
        id={id}
        type="button"
        variant={primary ? "default" : "outline"}
        className="h-auto min-h-11 w-full py-2 text-balance whitespace-normal sm:w-auto"
        disabled={pendingLabel !== null}
        aria-describedby={describedBy}
        onClick={() => input.current?.click()}
      >
        <Icon icon={FileSendIcon} aria-hidden="true" />
        {pendingLabel ?? label}
      </Button>
      <input
        ref={input}
        type="file"
        accept={LABEL_FILE_ACCEPT}
        hidden
        aria-label="Arquivo da etiqueta de envio"
        onChange={(event) => {
          const file = event.target.files?.[0];
          // Cleared so the same file can be picked again.
          if (input.current !== null) {
            input.current.value = "";
          }
          if (file !== undefined) {
            onFile(file);
          }
        }}
      />
    </>
  );
}
