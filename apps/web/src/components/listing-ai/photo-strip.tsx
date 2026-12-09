import { Icon } from "@/components/icons/icon";
import { RefreshCircleIcon } from "@/components/icons/solar";
import { cn } from "@/lib/utils";

/** One photo of the listing as it will go out: the version in use at its position. */
export interface StripPhoto {
  position: number;
  name: string;
  src: string;
  isAi: boolean;
  running: boolean;
}

function StripBadges({ photo }: { photo: StripPhoto }) {
  return (
    <>
      {photo.isAi ? (
        <span className="absolute top-1.5 left-1.5 rounded-full bg-primary px-1.5 text-[0.625rem] font-semibold text-primary-foreground">
          IA
        </span>
      ) : null}
      {photo.running ? (
        <span className="absolute right-1.5 bottom-1.5 flex size-6 items-center justify-center rounded-full bg-black/60 text-white">
          <Icon icon={RefreshCircleIcon} className="size-3.5 animate-spin" aria-hidden="true" />
        </span>
      ) : null}
    </>
  );
}

/**
 * The listing's photos in order, each showing the version in use; a click opens that photo's
 * choices below the strip.
 */
export function PhotoStrip({
  photos,
  openPosition,
  onOpen,
}: {
  photos: readonly StripPhoto[];
  openPosition: number;
  onOpen: (position: number) => void;
}) {
  return (
    <ul
      aria-label="Fotos do anúncio"
      className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1 @3xl:grid @3xl:grid-cols-9 @3xl:overflow-visible"
    >
      {photos.map((photo) => {
        const open = photo.position === openPosition;
        return (
          <li key={photo.position} className="w-20 shrink-0 @3xl:w-auto">
            <button
              type="button"
              aria-pressed={open}
              aria-label={`${photo.name}: ${photo.isAi ? "versão da IA" : "foto original"}${photo.running ? ", a IA está trabalhando" : ""}`}
              onClick={() => onOpen(photo.position)}
              className={cn(
                "flex w-full flex-col items-center gap-1 rounded-xl border-2 p-0.5 text-xs outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                open
                  ? "border-primary bg-primary/10 font-medium"
                  : "border-transparent hover:border-border",
              )}
            >
              <span className="relative block w-full">
                <img
                  src={photo.src}
                  alt=""
                  width={96}
                  height={96}
                  className="aspect-square w-full rounded-lg bg-muted object-cover"
                />
                <StripBadges photo={photo} />
              </span>
              <span className="pb-0.5">{photo.name}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
