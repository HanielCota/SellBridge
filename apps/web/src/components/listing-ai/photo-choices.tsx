import { useState } from "react";
import { Icon } from "@/components/icons/icon";
import {
  AltArrowLeftIcon,
  AltArrowRightIcon,
  CheckCircleIcon,
  MagniferIcon,
} from "@/components/icons/solar";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

/** One photo the reseller may put in the listing; `draftId` null is the supplier's. */
export interface PhotoChoice {
  src: string;
  label: string;
  draftId: string | null;
}

function SelectButton({ selected, onSelect }: { selected: boolean; onSelect: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onSelect}
      className={cn(
        "flex min-h-11 w-full items-center justify-center gap-1 rounded-lg text-xs font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
        selected ? "bg-primary/10 text-primary" : "bg-muted hover:bg-muted/70",
      )}
    >
      {selected ? <Icon icon={CheckCircleIcon} className="size-3.5" aria-hidden="true" /> : null}
      {selected ? "Em uso" : "Usar esta"}
    </button>
  );
}

function PhotoTile({
  choice,
  selected,
  onOpen,
  onSelect,
}: {
  choice: PhotoChoice;
  selected: boolean;
  onOpen: () => void;
  onSelect: () => void;
}) {
  return (
    <li className="flex min-w-0 flex-col items-center gap-1.5 text-xs @xl:w-36">
      <button
        type="button"
        onClick={onOpen}
        aria-label={`Ver ${choice.label} em tela cheia`}
        className={cn(
          "group relative w-full rounded-xl border-2 p-0.5 outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
          selected ? "border-primary" : "border-transparent hover:border-border",
        )}
      >
        <img
          src={choice.src}
          alt=""
          width={160}
          height={160}
          loading="lazy"
          className="aspect-square w-full cursor-zoom-in rounded-lg bg-muted object-cover"
        />
        <span className="absolute right-1.5 bottom-1.5 flex size-6 items-center justify-center rounded-full bg-black/60 text-white">
          <Icon icon={MagniferIcon} className="size-3.5" aria-hidden="true" />
        </span>
      </button>
      <span>{choice.label}</span>
      <SelectButton selected={selected} onSelect={onSelect} />
    </li>
  );
}

function ViewerNavigation({
  index,
  total,
  onMove,
}: {
  index: number;
  total: number;
  onMove: (step: number) => void;
}) {
  if (total < 2) {
    return null;
  }

  return (
    <div className="flex items-center justify-center gap-3">
      <Button type="button" variant="outline" size="icon" onClick={() => onMove(-1)}>
        <Icon icon={AltArrowLeftIcon} aria-hidden="true" />
        <span className="sr-only">Foto anterior</span>
      </Button>
      <span className="text-sm text-muted-foreground">
        {index + 1} de {total}
      </span>
      <Button type="button" variant="outline" size="icon" onClick={() => onMove(1)}>
        <Icon icon={AltArrowRightIcon} aria-hidden="true" />
        <span className="sr-only">Próxima foto</span>
      </Button>
    </div>
  );
}

function ChooseInViewerButton({ selected, onChoose }: { selected: boolean; onChoose: () => void }) {
  return (
    <Button
      type="button"
      size="lg"
      className="min-h-11 w-full"
      variant={selected ? "secondary" : "default"}
      disabled={selected}
      onClick={onChoose}
    >
      {selected ? <Icon icon={CheckCircleIcon} aria-hidden="true" /> : null}
      {selected ? "Esta foto vai no anúncio" : "Usar esta foto"}
    </Button>
  );
}

/** The chosen photo at full size, with the other choices one arrow away and the pick at hand. */
function PhotoViewer({
  name,
  choices,
  index,
  chosenDraftId,
  onIndexChange,
  onClose,
  onChoose,
}: {
  name: string;
  choices: readonly PhotoChoice[];
  index: number;
  chosenDraftId: string | null;
  onIndexChange: (index: number) => void;
  onClose: () => void;
  onChoose: (draftId: string | null) => void;
}) {
  const choice = choices[index];

  if (choice === undefined) {
    return null;
  }

  const selected = choice.draftId === chosenDraftId;
  const move = (step: number) => onIndexChange((index + step + choices.length) % choices.length);

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent
        className="max-w-[min(56rem,calc(100vw-1rem))] gap-3 p-3 sm:max-w-[min(56rem,calc(100vw-2rem))]"
        onKeyDown={(event) => {
          if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
            move(event.key === "ArrowLeft" ? -1 : 1);
          }
        }}
      >
        <DialogTitle className="px-1 pr-10 text-sm">
          {name} · {choice.label}
        </DialogTitle>
        <DialogDescription className="sr-only">
          Foto em tamanho grande. Use as setas para ver as outras opções.
        </DialogDescription>
        <img
          src={choice.src}
          alt={`${name}, ${choice.label}`}
          className="max-h-[70dvh] w-full rounded-xl bg-muted object-contain"
        />
        <ViewerNavigation index={index} total={choices.length} onMove={move} />
        <ChooseInViewerButton
          selected={selected}
          onChoose={() => {
            onChoose(choice.draftId);
            onClose();
          }}
        />
      </DialogContent>
    </Dialog>
  );
}

/**
 * The photos the reseller may use in one place of the listing: each opens at full size on a
 * click, and "Usar esta" (or the viewer's main button) picks it.
 */
export function PhotoChoices({
  name,
  choices,
  chosenDraftId,
  onChoose,
}: {
  name: string;
  choices: readonly PhotoChoice[];
  chosenDraftId: string | null;
  onChoose: (draftId: string | null) => void;
}) {
  const [openIndex, setOpenIndex] = useState<number | null>(null);

  return (
    <>
      <ul
        aria-label={`Escolha a ${name.toLowerCase()}`}
        className="grid grid-cols-2 gap-2 @xl:flex @xl:flex-wrap"
      >
        {choices.map((choice, index) => (
          <PhotoTile
            key={choice.draftId ?? "original"}
            choice={choice}
            selected={choice.draftId === chosenDraftId}
            onOpen={() => setOpenIndex(index)}
            onSelect={() => onChoose(choice.draftId)}
          />
        ))}
      </ul>
      {openIndex === null ? null : (
        <PhotoViewer
          name={name}
          choices={choices}
          index={openIndex}
          chosenDraftId={chosenDraftId}
          onIndexChange={setOpenIndex}
          onClose={() => setOpenIndex(null)}
          onChoose={onChoose}
        />
      )}
    </>
  );
}
