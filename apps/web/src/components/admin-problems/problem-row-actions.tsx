import type { ProblemListItem } from "@sellbridge/database/repositories";
import { isMoneyProblem } from "@sellbridge/shared/problem-areas";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import { Icon, type IconData } from "@/components/icons/icon";
import {
  CheckCircleIcon,
  CopyIcon,
  DocumentTextIcon,
  MenuDotsIcon,
  UndoLeftIcon,
} from "@/components/icons/solar";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { adminSetProblemResolved } from "@/features/admin-problems/problems.functions";
import { PROBLEMS_QUERY_KEY } from "@/features/admin-problems/problems.queries";
import { problemReportText } from "@/features/admin-problems/problem-titles";
import { copyToClipboard } from "@/lib/clipboard";
import { errorMessage } from "@/lib/errors";

function useSetResolved(item: ProblemListItem) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (resolved: boolean) =>
      adminSetProblemResolved({ data: { problemId: item.id, resolved } }),
    onSuccess: async ({ resolved }) => {
      toast.success(resolved ? "Problema marcado como resolvido" : "Problema reaberto");
      await queryClient.invalidateQueries({ queryKey: PROBLEMS_QUERY_KEY });
    },
    onError: (error) => toast.error(errorMessage(error), { id: "action-error" }),
  });
}

/**
 * The row's one action. Money is resolved on its page, where the refund or the decision is
 * done first; anything else is marked here.
 */
function ResolveButton({ item }: { item: ProblemListItem }) {
  const setResolved = useSetResolved(item);
  if (item.resolvedAt !== null) {
    return (
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={setResolved.isPending}
        onClick={() => setResolved.mutate(false)}
      >
        <Icon icon={UndoLeftIcon} aria-hidden="true" />
        {setResolved.isPending ? "Reabrindo…" : "Reabrir"}
      </Button>
    );
  }
  if (isMoneyProblem(item.event)) {
    return (
      <Button asChild variant="outline" size="sm">
        <Link to="/admin/problemas/$problemId" params={{ problemId: item.id }}>
          Resolver o dinheiro
        </Link>
      </Button>
    );
  }
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      disabled={setResolved.isPending}
      onClick={() => setResolved.mutate(true)}
    >
      <Icon icon={CheckCircleIcon} aria-hidden="true" />
      {setResolved.isPending ? "Salvando…" : "Marcar como resolvido"}
    </Button>
  );
}

function MenuItem({
  icon,
  label,
  onSelect,
}: {
  icon: IconData;
  label: string;
  onSelect: () => void;
}) {
  return (
    <DropdownMenuItem className="text-foreground *:[svg]:text-foreground" onSelect={onSelect}>
      <Icon icon={icon} aria-hidden="true" />
      {label}
    </DropdownMenuItem>
  );
}

function ProblemMenu({ item, title }: { item: ProblemListItem; title: string }) {
  const navigate = useNavigate();
  const report = problemReportText({
    ...item,
    firstSeenAt: new Date(item.firstSeenAt),
    lastSeenAt: new Date(item.lastSeenAt),
  });
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="ghost" size="icon" aria-label={`Mais ações: ${title}`}>
          <Icon icon={MenuDotsIcon} aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-56">
        <MenuItem
          icon={DocumentTextIcon}
          label="Ver detalhes"
          onSelect={() =>
            void navigate({ to: "/admin/problemas/$problemId", params: { problemId: item.id } })
          }
        />
        <MenuItem
          icon={CopyIcon}
          label="Copiar para o desenvolvedor"
          onSelect={() =>
            void copyToClipboard(report, "Copiado. Cole na conversa com o desenvolvedor.")
          }
        />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function ProblemRowActions({ item, title }: { item: ProblemListItem; title: string }) {
  return (
    <div className="flex items-center justify-end gap-1">
      <ResolveButton item={item} />
      <ProblemMenu item={item} title={title} />
    </div>
  );
}
