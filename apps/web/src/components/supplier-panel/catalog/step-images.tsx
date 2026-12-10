import { GalleryIcon, UploadMinimalisticIcon } from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";
import { isSupplierImageUrl } from "@sellbridge/shared/supplier-panel-image-urls";
import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type FormEvent,
  type ReactNode,
} from "react";
import { InlineFormError } from "@/components/form/inline-form-error";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { inputIdOf } from "@/features/supplier-panel/catalog/draft-form";
import { imageSourceLabel } from "@/features/supplier-panel/catalog/image-source";
import { PRODUCT_IMAGE_TYPES } from "@/features/supplier-panel/catalog/product-image-key";
import { useProductImageUpload } from "@/features/supplier-panel/catalog/use-product-image-upload";
import { FieldReason } from "./field-reason";
import type { StepProps } from "./step-details";
import { ACTION_ICONS } from "@/components/icons/action-icons";
import { Hint } from "@/components/ui/hint";

const MAX_IMAGES = 20;
const SetCoverIcon = ACTION_ICONS.setCover.icon;
const RemoveImageIcon = ACTION_ICONS.removeImage.icon;

function ImageRow({
  url,
  index,
  onRemove,
  onPromote,
}: {
  url: string;
  index: number;
  onRemove: () => void;
  onPromote: () => void;
}) {
  return (
    <li className="flex min-w-0 items-center gap-3 rounded-2xl border border-border bg-card p-2">
      <img
        src={url}
        alt={`Imagem ${index + 1}`}
        loading="lazy"
        draggable={false}
        className="size-16 shrink-0 rounded-xl bg-muted object-cover"
      />
      <div className="min-w-0 flex-1">
        <p className="text-footnote font-medium">{index === 0 ? "Capa" : `Imagem ${index + 1}`}</p>
        <p className="truncate text-footnote text-muted-foreground">{imageSourceLabel(url)}</p>
      </div>
      {index > 0 ? (
        <Hint label={ACTION_ICONS.setCover.hint} openOnTap={false}>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={onPromote}
            aria-label={`Usar a imagem ${index + 1} como capa`}
          >
            <Icon icon={SetCoverIcon} aria-hidden="true" />
          </Button>
        </Hint>
      ) : null}
      <Hint label={ACTION_ICONS.removeImage.hint} openOnTap={false}>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={onRemove}
          aria-label={`Remover a imagem ${index + 1}`}
        >
          <Icon icon={RemoveImageIcon} aria-hidden="true" />
        </Button>
      </Hint>
    </li>
  );
}

/** Why a pasted link cannot be added, or null when it can. */
function linkProblem(url: string, images: readonly string[]): string | null {
  if (!isSupplierImageUrl(url)) {
    return "Cole um link que comece com https://";
  }
  if (images.includes(url)) {
    return "Esta imagem já foi adicionada";
  }
  return null;
}

function AddImageForm({
  inputId,
  images,
  serverError,
  onAdd,
}: {
  inputId: string;
  images: readonly string[];
  serverError: string | undefined;
  onAdd: (url: string) => void;
}) {
  const [link, setLink] = useState("");
  const [linkError, setLinkError] = useState<string | null>(null);
  const full = images.length >= MAX_IMAGES;
  function add(event: FormEvent) {
    event.preventDefault();
    const url = link.trim();
    const problem = linkProblem(url, images);
    setLinkError(problem);
    if (problem !== null) {
      return;
    }
    setLink("");
    onAdd(url);
  }
  return (
    <form className="grid gap-2" onSubmit={add} noValidate>
      <Label htmlFor={inputId}>Ou cole o link da imagem</Label>
      <div className="flex gap-2">
        <Input
          id={inputId}
          value={link}
          onChange={(event) => setLink(event.target.value)}
          placeholder="https://"
          inputMode="url"
          autoCapitalize="off"
          autoCorrect="off"
          autoComplete="off"
          spellCheck={false}
          disabled={full}
          aria-invalid={linkError !== null || serverError !== undefined ? true : undefined}
        />
        <Button type="submit" variant="secondary" disabled={full}>
          Adicionar
        </Button>
      </div>
      <InlineFormError message={linkError ?? serverError ?? null} />
    </form>
  );
}

const ACCEPTED_TYPES = Object.keys(PRODUCT_IMAGE_TYPES).join(",");

function UploadHint() {
  return (
    <p className="text-footnote text-muted-foreground">
      PNG, JPG ou WEBP de até 5 MB. Também dá para arrastar as fotos para cá.
    </p>
  );
}

/** Says how many photos are still on their way while they upload. */
function PickPhotosButton({
  disabled,
  sending,
  onPick,
}: {
  disabled: boolean;
  sending: number;
  onPick: () => void;
}) {
  return (
    <Button
      type="button"
      variant="secondary"
      className="w-full sm:w-auto sm:justify-self-start"
      disabled={disabled || sending > 0}
      onClick={onPick}
    >
      <Icon icon={UploadMinimalisticIcon} aria-hidden="true" />
      {sending > 0
        ? `Enviando ${sending === 1 ? "imagem" : `${sending} imagens`}…`
        : "Enviar do celular ou computador"}
    </Button>
  );
}

function ImageList({
  images,
  label,
  onChange,
}: {
  images: readonly string[];
  label: string;
  onChange: (imageUrls: string[]) => void;
}) {
  if (images.length === 0) {
    return (
      <div className="flex flex-col items-center gap-2 rounded-2xl border border-dashed border-border px-6 py-10 text-center text-sm text-muted-foreground">
        <Icon icon={GalleryIcon} className="size-7" weight="light" aria-hidden="true" />
        As imagens enviadas ou adicionadas por link aparecem aqui.
      </div>
    );
  }
  const without = (index: number) => images.filter((_, position) => position !== index);
  return (
    // min-w-0: a long link truncates instead of widening the whole step past its card.
    <ol className="grid min-w-0 gap-2" aria-label={label}>
      {images.map((url, index) => (
        <ImageRow
          key={url}
          url={url}
          index={index}
          onRemove={() => onChange(without(index))}
          onPromote={() => onChange([url, ...without(index)])}
        />
      ))}
    </ol>
  );
}

function useDeviceImages({
  supplierId,
  images,
  onChange,
}: {
  supplierId: string;
  images: readonly string[];
  onChange: (imageUrls: string[]) => void;
}) {
  const latestImages = useRef(images);
  const uploading = useRef(false);
  const { upload, sending, error } = useProductImageUpload(supplierId);

  useEffect(() => {
    latestImages.current = images;
  }, [images]);

  function changeImages(next: string[]) {
    latestImages.current = next;
    onChange(next);
  }

  async function send(files: readonly File[]) {
    const room = MAX_IMAGES - latestImages.current.length;
    if (uploading.current || room <= 0 || files.length === 0) return;

    uploading.current = true;
    try {
      const uploaded = await upload(files.slice(0, room));
      // Keep changes made through the link field or preview while the upload was in progress.
      const current = latestImages.current;
      const additions = uploaded.slice(0, Math.max(0, MAX_IMAGES - current.length));
      if (additions.length > 0) changeImages([...current, ...additions]);
    } finally {
      uploading.current = false;
    }
  }

  return { send, sending, error, changeImages };
}

function ImageDropArea({
  disabled,
  onFiles,
  children,
}: {
  disabled: boolean;
  onFiles: (files: File[]) => Promise<void>;
  children: ReactNode;
}) {
  const [isDragOver, setIsDragOver] = useState(false);

  function dragOver(event: DragEvent<HTMLDivElement>) {
    const { dataTransfer } = event;
    if (!dataTransfer.types.includes("Files")) return;

    event.preventDefault();
    const acceptsDrop =
      !disabled &&
      Array.from(dataTransfer.items).some(
        (item) => item.kind === "file" && Object.hasOwn(PRODUCT_IMAGE_TYPES, item.type),
      );
    dataTransfer.dropEffect = acceptsDrop ? "copy" : "none";
    setIsDragOver(acceptsDrop);
  }

  function dragLeave(event: DragEvent<HTMLDivElement>) {
    if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) {
      return;
    }
    setIsDragOver(false);
  }

  function dropped(event: DragEvent<HTMLDivElement>) {
    setIsDragOver(false);
    if (!event.dataTransfer.types.includes("Files")) return;

    event.preventDefault();
    const files = Array.from(event.dataTransfer.files).filter((file) =>
      Object.hasOwn(PRODUCT_IMAGE_TYPES, file.type),
    );
    void onFiles(files);
  }

  return (
    <div
      data-file-drag={isDragOver && !disabled ? "" : undefined}
      className="grid min-w-0 gap-4 rounded-2xl data-[file-drag]:outline-2 data-[file-drag]:outline-offset-4 data-[file-drag]:outline-brand-strong"
      onDragOver={dragOver}
      onDragLeave={dragLeave}
      onDrop={dropped}
    >
      {children}
    </div>
  );
}

/**
 * Upload from the device, a pasted link and the list with cover and removal: one set of photos
 * (the product's, or one colour's in a grid). The first photo is the cover.
 */
export function ProductImages({
  supplierId,
  images,
  inputId,
  label,
  serverError,
  onChange,
}: {
  supplierId: string;
  images: readonly string[];
  /** The id of the link field, unique on the page. */
  inputId: string;
  /** How screen readers name the list, e.g. "Imagens do produto". */
  label: string;
  serverError?: string | undefined;
  onChange: (imageUrls: string[]) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const { send, sending, error, changeImages } = useDeviceImages({ supplierId, images, onChange });
  const full = images.length >= MAX_IMAGES;

  function picked(event: ChangeEvent<HTMLInputElement>) {
    const picker = event.currentTarget;
    const files = Array.from(picker.files ?? []);
    // Clear the picker so choosing the same photo again still fires a change.
    picker.value = "";
    void send(files);
  }

  return (
    <ImageDropArea disabled={full || sending > 0} onFiles={send}>
      <div className="grid gap-2">
        <input
          ref={input}
          type="file"
          accept={ACCEPTED_TYPES}
          multiple
          className="sr-only"
          tabIndex={-1}
          aria-hidden="true"
          onChange={picked}
        />
        <PickPhotosButton disabled={full} sending={sending} onPick={() => input.current?.click()} />
        <UploadHint />
        <InlineFormError message={error} />
      </div>
      <AddImageForm
        inputId={inputId}
        images={images}
        serverError={serverError}
        onAdd={(url) => changeImages([...images, url])}
      />
      <ImageList images={images} label={label} onChange={changeImages} />
    </ImageDropArea>
  );
}

export function StepImages({
  values,
  errors,
  reasons,
  onChange,
  supplierId,
}: StepProps & { supplierId: string }) {
  return (
    <div className="grid gap-4">
      <p className="text-sm text-muted-foreground">A primeira imagem é a capa do anúncio.</p>
      <FieldReason field="imageUrls" reasons={reasons} />
      <ProductImages
        supplierId={supplierId}
        images={values.imageUrls}
        inputId={inputIdOf("imageUrls")}
        label="Imagens do produto"
        serverError={errors.imageUrls}
        onChange={(imageUrls) => onChange({ imageUrls })}
      />
    </div>
  );
}
