import type { SellableCatalogProduct } from "@sellbridge/database/repositories";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { errorMessage } from "@/lib/errors";
import { cardMembersQueryOptions } from "./card-members.queries";

/** The publish dialog's products, loaded (a model card's colours and sizes) before it opens. */
export function useCardPublishDialog() {
  const queryClient = useQueryClient();
  const [isPublishing, setIsPublishing] = useState(false);
  const [dialogProducts, setDialogProducts] = useState<SellableCatalogProduct[]>([]);
  const [openingId, setOpeningId] = useState<string | null>(null);
  /** `onOpened` closes whatever opened it (the product sheet) once the window is ready. */
  async function startPublishing(product: SellableCatalogProduct, onOpened?: () => void) {
    if (openingId !== null) {
      return;
    }
    setOpeningId(product.id);
    try {
      setDialogProducts(await queryClient.fetchQuery(cardMembersQueryOptions(product)));
      onOpened?.();
      setIsPublishing(true);
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setOpeningId(null);
    }
  }
  return { isPublishing, setIsPublishing, dialogProducts, openingId, startPublishing };
}
