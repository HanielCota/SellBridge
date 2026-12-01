import { stateSchema, type BrazilianState } from "@sellbridge/shared/brazilian-states";
import type { FilterGroupSpec } from "@/components/data/list-toolbar";
import { ALL_STATES, STATE_OPTIONS, stateLabel } from "./supplier-state-select";

export const ALL_CITIES = "__all__";

export interface SupplierLocation {
  state: string;
  cities: readonly string[];
}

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

function citiesOf(state: string, locations: readonly SupplierLocation[]): readonly string[] {
  return locations.find((location) => location.state === state)?.cities ?? [];
}

/**
 * State, then the cities of the state picked in the panel. The city waits for a state: with
 * every state picked there is nothing to narrow it down to.
 */
export function locationGroups(
  choice: LocationChoice,
  locations: readonly SupplierLocation[],
): FilterGroupSpec[] {
  if (choice.state === ALL_STATES) {
    return [stateGroup(choice.state)];
  }
  const cities = citiesOf(choice.state, locations);
  const city: FilterGroupSpec = {
    key: "city",
    label: "Cidade",
    options: [
      { value: ALL_CITIES, label: "Todas as cidades" },
      ...cities.map((name) => ({ value: name, label: name })),
    ],
    value: cities.includes(choice.city) ? choice.city : ALL_CITIES,
    defaultValue: ALL_CITIES,
  };
  return [stateGroup(choice.state), city];
}

/** The state and city to apply: a city left over from another state is dropped. */
export function locationOf(
  choice: { state: string | undefined; city: string | undefined },
  locations: readonly SupplierLocation[],
): { state: BrazilianState | undefined; city: string | undefined } {
  const state = stateSchema.safeParse(choice.state);
  if (!state.success) {
    return { state: undefined, city: undefined };
  }
  const city = choice.city;
  if (city === undefined || !citiesOf(state.data, locations).includes(city)) {
    return { state: state.data, city: undefined };
  }
  return { state: state.data, city };
}
