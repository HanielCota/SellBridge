import "react-easy-crop/react-easy-crop.css";
import { useEffect, useRef, useState } from "react";
import Cropper, { type Point } from "react-easy-crop";
import { type CoverFraming, maxZoomFor, WHOLE_PHOTO } from "@/features/own-cover/cover-framing";

const ZOOM_STEP = 0.05;

/** The side of the square on screen, which the crop library needs in pixels. */
function useSide() {
  const frame = useRef<HTMLDivElement>(null);
  const [side, setSide] = useState(0);

  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setSide(entry?.contentRect.width ?? 0));

    if (frame.current !== null) {
      observer.observe(frame.current);
    }

    return () => observer.disconnect();
  }, []);

  return { frame, side };
}

type ChangeFraming = (update: (current: CoverFraming) => CoverFraming) => void;

/** A plain point: the library copies it with a spread, which leaves out a DOMPoint's getters. */
function pointOf({ offsetX, offsetY }: CoverFraming, side: number): Point {
  return new DOMPoint(offsetX * side, offsetY * side).toJSON();
}

function ZoomSlider({
  zoom,
  maxZoom,
  onChange,
}: {
  readonly zoom: number;
  readonly maxZoom: number;
  readonly onChange: ChangeFraming;
}) {
  return (
    <label className="flex min-h-11 items-center gap-3 font-medium">
      Aproximar
      <input
        type="range"
        min={WHOLE_PHOTO.zoom}
        max={maxZoom}
        step={ZOOM_STEP}
        value={zoom}
        onChange={(event) => {
          const next = event.currentTarget.valueAsNumber;
          onChange((current) => ({ ...current, zoom: next }));
        }}
        className="h-11 min-w-0 flex-1 cursor-pointer accent-primary"
      />
    </label>
  );
}

/** Drags and zooms the photo inside the square cover; the margins it leaves go out white. */
export default function CoverCropper({
  source,
  framing,
  onChange,
}: {
  readonly source: string;
  readonly framing: CoverFraming;
  /** Takes an updater: a pinch moves and zooms in the same instant. */
  readonly onChange: ChangeFraming;
}) {
  const { frame, side } = useSide();
  const [maxZoom, setMaxZoom] = useState(WHOLE_PHOTO.zoom);
  return (
    <div className="space-y-2">
      <div
        ref={frame}
        className="relative aspect-square w-full touch-none overflow-hidden rounded-2xl bg-white ring-1 ring-border"
      >
        {side === 0 ? null : (
          <Cropper
            image={source}
            crop={pointOf(framing, side)}
            zoom={framing.zoom}
            minZoom={WHOLE_PHOTO.zoom}
            maxZoom={maxZoom}
            cropSize={{ width: side, height: side }}
            objectFit="contain"
            showGrid={false}
            cropperProps={{ "aria-label": "Sua foto. Use as setas para mover." }}
            onCropChange={(point) =>
              onChange((current) => ({
                ...current,
                offsetX: point.x / side,
                offsetY: point.y / side,
              }))
            }
            onZoomChange={(zoom) => onChange((current) => ({ ...current, zoom }))}
            onMediaLoaded={({ naturalWidth, naturalHeight }) =>
              setMaxZoom(maxZoomFor({ width: naturalWidth, height: naturalHeight }))
            }
          />
        )}
      </div>
      {maxZoom <= WHOLE_PHOTO.zoom ? null : (
        <ZoomSlider zoom={framing.zoom} maxZoom={maxZoom} onChange={onChange} />
      )}
    </div>
  );
}
