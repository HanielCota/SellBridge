import { lazy, Suspense } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import type { CoverFraming } from "@/features/own-cover/cover-framing";

// Only who adjusts the photo downloads the crop library.
const CoverCropper = lazy(() => import("./cover-cropper"));

const UNREADABLE = "Não conseguimos abrir essa foto. Escolha uma foto em JPG ou PNG.";

/** The photo being looked at before it is sent. */
export interface OwnCoverDraft {
  readonly file: File;
  /** Where the browser shows the file from. */
  readonly source: string;
  readonly framing: CoverFraming;
  readonly adjusting: boolean;
  /** Why the photo was refused, in the reseller's words. */
  readonly problem: string | null;
  /** The file itself cannot go: only another photo helps. */
  readonly unusable: boolean;
}

export interface OwnCoverLabels {
  readonly send: string;
  readonly sending: string;
}

type ChangeDraft = (change: (current: OwnCoverDraft) => OwnCoverDraft) => void;

function Photo({
  draft,
  onChange,
}: {
  readonly draft: OwnCoverDraft;
  readonly onChange: ChangeDraft;
}) {
  if (!draft.adjusting) {
    return (
      <img
        src={draft.source}
        alt="Como a capa vai ficar"
        width={328}
        height={328}
        className="aspect-square w-full rounded-2xl bg-white object-contain ring-1 ring-border"
        onError={() => onChange((current) => ({ ...current, problem: UNREADABLE, unusable: true }))}
      />
    );
  }

  return (
    <Suspense fallback={<Skeleton className="aspect-square w-full rounded-2xl" />}>
      <CoverCropper
        source={draft.source}
        framing={draft.framing}
        onChange={(update) =>
          onChange((current) => ({ ...current, framing: update(current.framing) }))
        }
      />
    </Suspense>
  );
}

function hintOf(draft: OwnCoverDraft): string {
  if (draft.unusable) {
    return "Essa foto não pode ser usada.";
  }

  return draft.adjusting
    ? "Arraste a foto e aproxime se o produto estiver pequeno."
    : "Já deixamos a foto quadrada. É assim que ela vai aparecer.";
}

function sendLabel(draft: OwnCoverDraft, sending: boolean, labels: OwnCoverLabels): string {
  if (sending) {
    return labels.sending;
  }

  return draft.problem === null ? labels.send : "Tentar de novo";
}

interface ActionsProps {
  readonly sending: boolean;
  readonly labels: OwnCoverLabels;
  readonly onChange: ChangeDraft;
  readonly onSend: () => void;
  readonly onPickAnother: () => void;
  readonly onClose: () => void;
}

/** A photo that cannot be used leaves one way on: another photo. */
function Actions({
  draft,
  sending,
  labels,
  onChange,
  onSend,
  onPickAnother,
  onClose,
}: ActionsProps & { readonly draft: OwnCoverDraft }) {
  return (
    <div className="grid gap-2 *:min-h-11">
      {draft.unusable ? (
        <Button type="button" onClick={onPickAnother}>
          Escolher outra foto
        </Button>
      ) : (
        <Button type="button" disabled={sending} onClick={onSend}>
          {sendLabel(draft, sending, labels)}
        </Button>
      )}
      {draft.unusable || draft.adjusting ? null : (
        <Button
          type="button"
          variant="outline"
          disabled={sending}
          onClick={() => onChange((current) => ({ ...current, adjusting: true }))}
        >
          Ajustar foto
        </Button>
      )}
      <Button type="button" variant="ghost" disabled={sending} onClick={onClose}>
        Cancelar
      </Button>
    </div>
  );
}

/** Shows the photo as the cover it becomes, lets it be adjusted, and sends it. */
export function OwnCoverDialog({
  draft,
  ...actions
}: ActionsProps & { readonly draft: OwnCoverDraft | null }) {
  const { sending, onChange, onClose } = actions;
  return (
    <Dialog open={draft !== null} onOpenChange={(open) => (open || sending ? null : onClose())}>
      {draft === null ? null : (
        <DialogContent showCloseButton={false} className="gap-4 p-5 sm:p-7">
          <DialogHeader>
            <DialogTitle>Sua foto</DialogTitle>
            <DialogDescription className={draft.unusable ? "sr-only" : undefined}>
              {hintOf(draft)}
            </DialogDescription>
          </DialogHeader>
          {draft.unusable ? null : <Photo draft={draft} onChange={onChange} />}
          {draft.problem === null ? null : (
            <p role="alert" className="font-medium text-destructive">
              {draft.problem}
            </p>
          )}
          <Actions draft={draft} {...actions} />
        </DialogContent>
      )}
    </Dialog>
  );
}
