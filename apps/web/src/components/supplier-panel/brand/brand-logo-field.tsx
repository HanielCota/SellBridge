import { type RefObject, useRef } from "react";
import { Icon } from "@/components/icons/icon";
import { TrashBinTrashIcon, UploadMinimalisticIcon } from "@/components/icons/solar";
import { Button } from "@/components/ui/button";
import type { BrandLogoState } from "@/features/supplier-panel/brand/use-brand-logo";

const LOGO_HINT_ID = "brand-logo-hint";
const LOGO_ERROR_ID = "brand-logo-error";

interface BrandLogoFieldProps {
  logo: BrandLogoState;
}

function LogoThumbnail({ logoUrl }: { logoUrl: string | null }) {
  if (logoUrl === null) {
    return (
      <span className="flex size-20 shrink-0 items-center justify-center rounded-2xl border border-dashed border-border bg-muted/40 text-center text-footnote text-muted-foreground">
        Sem logo
      </span>
    );
  }
  return (
    <img
      src={logoUrl}
      alt="Logo da sua marca"
      className="size-20 shrink-0 rounded-2xl border bg-muted object-contain"
    />
  );
}

function logoStatus(logo: BrandLogoFieldProps["logo"]): string | null {
  if (logo.activity === "sending") return "Enviando logo…";
  if (logo.activity === "removing") return "Removendo logo…";
  return logo.notice;
}

function LogoMessage({ error, status }: { error: string | null; status: string | null }) {
  if (error !== null) {
    return (
      <p id={LOGO_ERROR_ID} role="alert" className="text-destructive">
        {error}
      </p>
    );
  }
  if (status === null) return null;
  return <p className="text-muted-foreground">{status}</p>;
}

/** "Logo": sent and saved at once, shown in the catalog preview beside the fields. */
export function BrandLogoField({ logo }: BrandLogoFieldProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const isBusy = logo.activity !== "idle";
  const status = logoStatus(logo);
  return (
    <div className="grid gap-2">
      <p className="text-sm font-medium" id="brand-logo-label">
        Logo
      </p>
      <div className="flex items-center gap-4">
        <LogoThumbnail logoUrl={logo.logoUrl} />
        <div className="flex min-w-0 flex-wrap gap-2">
          <Button
            type="button"
            variant="secondary"
            className="min-h-11"
            disabled={isBusy}
            aria-describedby={logo.error === null ? LOGO_HINT_ID : LOGO_ERROR_ID}
            onClick={() => inputRef.current?.click()}
          >
            <Icon icon={UploadMinimalisticIcon} aria-hidden="true" />
            {logo.logoUrl === null ? "Enviar logo" : "Trocar logo"}
          </Button>
          {logo.logoUrl === null ? null : (
            <Button
              type="button"
              variant="ghost"
              className="min-h-11"
              disabled={isBusy}
              onClick={() => void logo.remove()}
            >
              <Icon icon={TrashBinTrashIcon} aria-hidden="true" />
              Remover logo
            </Button>
          )}
        </div>
      </div>
      <p id={LOGO_HINT_ID} className="text-footnote text-muted-foreground">
        PNG, JPG ou WebP, com até 5 MB. Fica melhor quadrado, com fundo branco ou transparente.
        Salva na hora.
      </p>
      <LogoPicker inputRef={inputRef} onPick={(file) => void logo.upload(file)} />
      <div aria-live="polite" className="min-h-5 text-footnote">
        <LogoMessage error={logo.error} status={status} />
      </div>
    </div>
  );
}

function LogoPicker({
  inputRef,
  onPick,
}: {
  inputRef: RefObject<HTMLInputElement | null>;
  onPick: (file: File) => void;
}) {
  return (
    <input
      ref={inputRef}
      type="file"
      accept="image/png,image/jpeg,image/webp"
      aria-labelledby="brand-logo-label"
      className="sr-only"
      tabIndex={-1}
      onChange={(event) => {
        const file = event.target.files?.[0];
        // Cleared so picking the same file again still sends it.
        const picker = event.currentTarget;
        picker.value = "";
        if (file !== undefined) onPick(file);
      }}
    />
  );
}
