import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { errorMessage } from "@/lib/errors";
import type { CreateMcpKeyInput } from "./mcp-keys";
import { createMcpKeyFn, getMcpKeys, revokeMcpKeyFn } from "./mcp-keys.functions";

const MCP_KEYS_QUERY_KEY = ["admin-mcp-keys"] as const;

export const mcpKeysQueryOptions = () =>
  queryOptions({ queryKey: MCP_KEYS_QUERY_KEY, queryFn: () => getMcpKeys() });

/** Creates a key and refreshes the list; the caller shows the returned secret. */
export function useCreateMcpKey() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateMcpKeyInput) => createMcpKeyFn({ data: input }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: MCP_KEYS_QUERY_KEY });
    },
  });
}

export function useRevokeMcpKey(onDone: () => void) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (adminMcpKeyId: string) => revokeMcpKeyFn({ data: { adminMcpKeyId } }),
    onSuccess: async () => {
      toast.success("Chave revogada. O Claude que a usava já não consegue ler os Problemas.");
      await queryClient.invalidateQueries({ queryKey: MCP_KEYS_QUERY_KEY });
      onDone();
    },
    onError: (error) => toast.error(errorMessage(error), { id: "action-error" }),
  });
}
