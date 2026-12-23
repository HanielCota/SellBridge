import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Icon } from "@/components/icons/icon";
import { CameraIcon } from "@/components/icons/solar";
import { Button } from "@/components/ui/button";
import { publishWithOwnCover } from "@/features/listings/listings.functions";
import { useOwnCoverPicker } from "./use-own-cover-picker";

const LABELS = { send: "Publicar com esta foto", sending: "Publicando..." };

/** "Enviar minha foto" on a listing that waits for its cover: it publishes with it, without AI. */
export function SendOwnCoverButton({
  listingId,
  productId,
  className,
}: {
  readonly listingId: string;
  readonly productId: string;
  readonly className?: string;
}) {
  const queryClient = useQueryClient();
  const picker = useOwnCoverPicker({
    productId,
    labels: LABELS,
    onSent: async ({ fileName }) => {
      await publishWithOwnCover({ data: { listingId, productId, fileName } });
      toast.success("Publicando com a sua foto.");
      // The card leaves this state with the refresh, and the dialog closes with it.
      void queryClient.invalidateQueries({ queryKey: ["listings"] });
    },
  });
  return (
    <>
      <Button type="button" size="sm" className={className} onClick={picker.pick}>
        {/* Two cards side by side on a phone leave no room for the icon beside the label. */}
        <Icon icon={CameraIcon} weight="bold" className="max-sm:hidden" aria-hidden="true" />
        <span className="sm:hidden">Enviar foto</span>
        <span className="max-sm:hidden">Enviar minha foto</span>
      </Button>
      {picker.element}
    </>
  );
}
