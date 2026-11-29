import { CloseIcon } from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";
import { Button } from "@/components/ui/button";
import { NO_SITUATION_FILTER, type StaffTicketsSearch } from "@sellbridge/shared/schemas";
import { SUPPORT_TOPICS } from "@sellbridge/shared/support-topics";
import { useQuery } from "@tanstack/react-query";
import { supportTeamQueryOptions } from "@/features/support/support.queries";

/*
 * The filters the performance screen opens the queue with (a person, a subject, a kind of
 * customer). They have no control of their own in the toolbar, so they show as removable chips.
 */

const ORIGIN_CHIPS = { revendedor: "Revendedores", fornecedor: "Fornecedores" } as const;

/** The situation's name from any topic, so it still reads right if the topic filter changes. */
function situationLabel(situationId: string): string {
  if (situationId === NO_SITUATION_FILTER) {
    return "Sem detalhe";
  }
  const situation = Object.values(SUPPORT_TOPICS)
    .flatMap((topics) => topics.flatMap((topic) => topic.situations))
    .find((candidate) => candidate.id === situationId);
  return situation?.label ?? "Situação escolhida";
}

function Chip({ label, onRemove }: { label: string; onRemove: () => void }) {
  return (
    <Button variant="secondary" size="xs" onClick={onRemove} aria-label={`Tirar o filtro ${label}`}>
      {label}
      <Icon icon={CloseIcon} data-icon="inline-end" aria-hidden="true" weight="bold" />
    </Button>
  );
}

export function StaffShortcutFilters({
  search,
  onChange,
}: {
  search: StaffTicketsSearch;
  onChange: (patch: Partial<StaffTicketsSearch>) => void;
}) {
  const team = useQuery({
    ...supportTeamQueryOptions(),
    enabled: search.responsavel !== undefined,
  });
  if (
    search.responsavel === undefined &&
    search.situacao === undefined &&
    search.origem === undefined
  ) {
    return null;
  }
  const person =
    team.data?.find((member) => member.id === search.responsavel)?.name ?? "Pessoa da equipe";
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
      Filtrando por
      {search.responsavel === undefined ? null : (
        <Chip label={person} onRemove={() => onChange({ responsavel: undefined })} />
      )}
      {search.situacao === undefined ? null : (
        <Chip
          label={situationLabel(search.situacao)}
          onRemove={() => onChange({ situacao: undefined })}
        />
      )}
      {search.origem === undefined ? null : (
        <Chip
          label={ORIGIN_CHIPS[search.origem]}
          onRemove={() => onChange({ origem: undefined })}
        />
      )}
    </div>
  );
}
