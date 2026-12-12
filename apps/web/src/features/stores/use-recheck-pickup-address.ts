import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { errorMessage } from "@/lib/errors";
import { pickupRecheckOutcome } from "./pickup-address-copy";
import { recheckPickupAddressFn } from "./stores.functions";

/** "Já cadastrei, conferir de novo": reads the store's addresses again and says what it found. */
export function useRecheckPickupAddress() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (storeConnectionId: string) =>
      recheckPickupAddressFn({ data: { storeConnectionId } }),
    onSuccess: async ({ result }) => {
      const outcome = pickupRecheckOutcome(result);
      toast[outcome.kind](outcome.title);
      await queryClient.invalidateQueries({ queryKey: ["stores"] });
    },
    onError: (error) => toast.error(errorMessage(error), { id: "action-error" }),
  });
}
