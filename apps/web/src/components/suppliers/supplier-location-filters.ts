import { stateSchema, type BrazilianState } from "@sellbridge/shared/brazilian-states";
import type { FilterGroupSpec } from "@/components/data/list-toolbar";
import { ALL_STATES, STATE_OPTIONS, stateLabel } from "./supplier-state-select";

export const ALL_CITIES = "__all__";

/** The state and city as the filter panel holds them, "all" included. */
export interface LocationChoice {
  state: string;
  city: string;
}

/** Every state, even the ones without suppliers yet: a reseller looks for their own. */
function stateGroup(state: string): FilterGroupSpec {
  return {
    key: "state",
    label: "Estado",
    options: [
      { value: ALL_STATES, label: stateLabel(ALL_STATES) },
      ...STATE_OPTIONS.map((option) => ({ value: option, label: stateLabel(option) })),
    ],
    value: state,
    defaultValue: ALL_STATES,
  };
}

function cityGroup(city: string, cities: readonly string[], lockedHint?: string): FilterGroupSpec {
  return {
    key: "city",
    label: "Cidade",
    options: [
      { value: ALL_CITIES, label: "Todas as cidades" },
      ...cities.map((name) => ({ value: name, label: name })),
    ],
    value: city,
    defaultValue: ALL_CITIES,
    asDropdown: true,
    ...(lockedHint === undefined ? {} : { lockedHint }),
  };
}

/**
 * State, then every city of the state picked in the panel, with suppliers or not. The city
 * stays in sight but locked until a state is picked and while its cities load.
 *
 * @param cities - The picked state's cities; undefined while they load.
 */
export function locationGroups(
  choice: LocationChoice,
  cities: readonly string[] | undefined,
): FilterGroupSpec[] {
  if (choice.state === ALL_STATES) {
    return [stateGroup(choice.state), cityGroup(choice.city, [], "Escolha um estado primeiro")];
  }
  if (cities === undefined) {
    return [stateGroup(choice.state), cityGroup(choice.city, [], "Carregando cidades…")];
  }
  if (cities.length === 0) {
    return [
      stateGroup(choice.state),
      cityGroup(choice.city, [], "Não deu para carregar as cidades agora"),
    ];
  }
  return [stateGroup(choice.state), cityGroup(choice.city, cities)];
}

/** The state and city to apply: a city that is not one of the state's is dropped. */
export function locationOf(
  choice: { state: string | undefined; city: string | undefined },
  cities: readonly string[],
): { state: BrazilianState | undefined; city: string | undefined } {
  const state = stateSchema.safeParse(choice.state);
  if (!state.success) {
    return { state: undefined, city: undefined };
  }
  const city = choice.city;
  if (city === undefined || !cities.includes(city)) {
    return { state: state.data, city: undefined };
  }
  return { state: state.data, city };
}
