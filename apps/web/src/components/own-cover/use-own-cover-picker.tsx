import { type RefObject, useRef, useState } from "react";
import { type CoverFraming, WHOLE_PHOTO } from "@/features/own-cover/cover-framing";
import { oversizeProblem, type SentCover, sendOwnCover } from "@/features/own-cover/send-own-cover";
import { UploadRefusedError } from "@/features/support/upload";
import { errorMessage } from "@/lib/errors";
import { type OwnCoverDraft, OwnCoverDialog, type OwnCoverLabels } from "./own-cover-dialog";

interface PickedPhoto {
  readonly file: File;
  readonly framing: CoverFraming;
}

function draftOf(photo: PickedPhoto, adjusting: boolean): OwnCoverDraft {
  const problem = oversizeProblem(photo.file.size);
  const source = URL.createObjectURL(photo.file);
  return { ...photo, source, adjusting, problem, unusable: problem !== null };
}

/** The photo in the dialog; the browser lets go of the one it replaces. */
function useDraft() {
  const [draft, setDraft] = useState<OwnCoverDraft | null>(null);

  function replace(next: OwnCoverDraft | null) {
    if (draft !== null) {
      URL.revokeObjectURL(draft.source);
    }

    setDraft(next);
  }

  return {
    draft,
    open: (photo: PickedPhoto, adjusting: boolean) => replace(draftOf(photo, adjusting)),
    close: () => replace(null),
    change: (update: (current: OwnCoverDraft) => OwnCoverDraft) =>
      setDraft((current) => (current === null ? null : update(current))),
  };
}

/** What went wrong, as the dialog shows it; no problem when the photo went through. */
type SendOutcome = Pick<OwnCoverDraft, "problem" | "unusable">;

/** Sends a photo once, however many times the button is clicked. */
function useSendOnce(productId: string, onSent: (cover: SentCover) => void | Promise<void>) {
  const inFlight = useRef(false);
  const [sending, setSending] = useState(false);

  async function send({ file, framing }: PickedPhoto): Promise<SendOutcome> {
    try {
      await onSent(await sendOwnCover(productId, file, framing));
      return { problem: null, unusable: false };
    } catch (error) {
      return { problem: errorMessage(error), unusable: error instanceof UploadRefusedError };
    }
  }

  async function sendOnce(photo: PickedPhoto, onDone: (outcome: SendOutcome) => void) {
    if (inFlight.current) {
      return;
    }

    inFlight.current = true;
    setSending(true);
    const outcome = await send(photo);
    inFlight.current = false;
    setSending(false);
    onDone(outcome);
  }

  return { sending, sendOnce };
}

function PhotoInput({
  ref,
  onPick,
}: {
  readonly ref: RefObject<HTMLInputElement | null>;
  readonly onPick: (file: File) => void;
}) {
  return (
    <input
      ref={ref}
      type="file"
      accept="image/jpeg,image/png,image/webp"
      aria-label="Escolher a sua foto"
      className="hidden"
      onChange={(event) => {
        const [file] = event.currentTarget.files ?? [];
        if (file !== undefined) {
          onPick(file);
        }
      }}
    />
  );
}

/**
 * The way from "Usar minha foto" to a stored cover: the device's own photo picker, the dialog that
 * shows and adjusts it, and the upload. `element` must be on the screen for it to work.
 */
export function useOwnCoverPicker({
  productId,
  labels,
  onSent,
}: {
  readonly productId: string;
  readonly labels: OwnCoverLabels;
  /** What to do with the stored cover; a failure shows in the dialog and keeps the photo. */
  readonly onSent: (cover: SentCover) => void | Promise<void>;
}) {
  const input = useRef<HTMLInputElement>(null);
  const { draft, open, close, change } = useDraft();
  const { sending, sendOnce } = useSendOnce(productId, onSent);
  const [sentPhoto, setSentPhoto] = useState<PickedPhoto | null>(null);

  function openPicker() {
    if (input.current !== null) {
      // The same file picked again must count as a new choice.
      input.current.value = "";
      input.current.click();
    }
  }

  function sendDraft(photo: OwnCoverDraft) {
    change((current) => ({ ...current, problem: null }));
    void sendOnce(photo, (outcome) => {
      if (outcome.problem !== null) {
        change((current) => ({ ...current, ...outcome }));
        return;
      }

      setSentPhoto({ file: photo.file, framing: photo.framing });
      close();
    });
  }

  const element = (
    <>
      <PhotoInput ref={input} onPick={(file) => open({ file, framing: WHOLE_PHOTO }, false)} />
      <OwnCoverDialog
        draft={draft}
        sending={sending}
        labels={labels}
        onChange={change}
        onSend={() => (draft === null ? undefined : sendDraft(draft))}
        onPickAnother={openPicker}
        onClose={close}
      />
    </>
  );

  return {
    element,
    pick: openPicker,
    /** Opens the last photo sent again, as it was left. */
    adjust: () => (sentPhoto === null ? undefined : open(sentPhoto, true)),
  };
}
