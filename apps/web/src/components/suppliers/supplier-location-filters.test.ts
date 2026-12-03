import { describe, expect, it } from "vitest";
import { ALL_STATES } from "./supplier-state-select";
import { ALL_CITIES, locationGroups, locationOf } from "./supplier-location-filters";

const SAO_PAULO_CITIES = ["Campinas", "Franca", "São Paulo"];

function cityOf(groups: ReturnType<typeof locationGroups>) {
  return groups.find((group) => group.key === "city");
}

describe("locationGroups", () => {
  it("lists every city of the state picked in the panel", () => {
    const city = cityOf(locationGroups({ state: "SP", city: ALL_CITIES }, SAO_PAULO_CITIES));

    expect(city?.options.map((option) => option.label)).toEqual([
      "Todas as cidades",
      "Campinas",
      "Franca",
      "São Paulo",
    ]);
    expect(city?.lockedHint).toBeUndefined();
  });

  it("keeps the city in sight but locked while every state is picked", () => {
    const city = cityOf(locationGroups({ state: ALL_STATES, city: ALL_CITIES }, undefined));

    expect(city?.lockedHint).toBe("Escolha um estado primeiro");
  });

  it("locks the city while the state's cities load", () => {
    const city = cityOf(locationGroups({ state: "AM", city: ALL_CITIES }, undefined));

    expect(city?.lockedHint).toBe("Carregando cidades…");
  });

  it("does not offer a city of another state", () => {
    const city = cityOf(locationGroups({ state: "SP", city: "Goiânia" }, SAO_PAULO_CITIES));

    expect(city?.options.some((option) => option.value === "Goiânia")).toBe(false);
  });

  it("shows the city as a dropdown, like the state, even with few cities", () => {
    const city = cityOf(locationGroups({ state: "SP", city: ALL_CITIES }, ["Franca"]));

    expect(city?.asDropdown).toBe(true);
  });
});

describe("locationOf", () => {
  it("keeps a city of the chosen state, even one without suppliers", () => {
    expect(locationOf({ state: "SP", city: "Campinas" }, SAO_PAULO_CITIES)).toEqual({
      state: "SP",
      city: "Campinas",
    });
  });

  it("drops a city left over from another state", () => {
    expect(locationOf({ state: "SP", city: "Goiânia" }, SAO_PAULO_CITIES)).toEqual({
      state: "SP",
      city: undefined,
    });
  });

  it("drops both when every state is chosen", () => {
    expect(locationOf({ state: ALL_STATES, city: "Goiânia" }, SAO_PAULO_CITIES)).toEqual({
      state: undefined,
      city: undefined,
    });
  });
});
