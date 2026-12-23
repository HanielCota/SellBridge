import { cn } from "@/lib/utils";

/** One photo of the listing as it will go out; `src` null while the AI still makes it. */
export interface StripPhoto {
  position: number;
  name: string;
  src: string | null;
}

/** The listing's photos in order; a click opens one large, below the strip. */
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
    // `mx-auto` on a shrinking list centers a few photos and still lets many scroll.
    <div className="-mx-1 flex overflow-x-auto px-1 py-1">
      <ul aria-label="Fotos do anúncio" className="mx-auto flex gap-2">
        {photos.map((photo) => (
          <li key={photo.position} className="w-18 shrink-0">
            <button
              type="button"
              aria-pressed={photo.position === openPosition}
              onClick={() => onOpen(photo.position)}
              className={cn(
                "flex w-full flex-col items-center gap-1 rounded-xl border-2 p-0.5 text-xs outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                photo.position === openPosition
                  ? "border-primary bg-primary/10 font-medium"
                  : "border-transparent hover:border-border",
              )}
            >
              <span className="flex aspect-square w-full items-center justify-center overflow-hidden rounded-lg bg-muted text-muted-foreground">
                {photo.src === null ? (
                  <span aria-hidden="true">IA…</span>
                ) : (
                  <img
                    src={photo.src}
                    alt=""
                    width={64}
                    height={64}
                    className="size-full object-cover"
                  />
                )}
              </span>
              <span className="pb-0.5">{photo.name}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
