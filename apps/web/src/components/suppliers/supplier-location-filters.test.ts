import { describe, expect, it } from "vitest";
import { ALL_STATES } from "./supplier-state-select";
import { ALL_CITIES, locationGroups, locationOf } from "./supplier-location-filters";

const LOCATIONS = [
  { state: "GO", cities: ["Goiânia"] },
  { state: "SP", cities: ["Campinas", "São Paulo"] },
];

function cityOptions(choice: { state: string; city: string }) {
  const city = locationGroups(choice, LOCATIONS).find((group) => group.key === "city");
  return city?.options.map((option) => option.label);
}

describe("locationGroups", () => {
  it("lists the cities of the state picked in the panel", () => {
    const options = cityOptions({ state: "SP", city: ALL_CITIES });

    expect(options).toEqual(["Todas as cidades", "Campinas", "São Paulo"]);
  });

  it("keeps the city in sight but locked while every state is picked", () => {
    const groups = locationGroups({ state: ALL_STATES, city: "Goiânia" }, LOCATIONS);
    const city = groups.find((group) => group.key === "city");

    expect(city?.lockedHint).toBe("Escolha um estado primeiro");
    expect(city?.value).toBe(ALL_CITIES);
  });

  it("locks the city and says so when the state has no supplier yet", () => {
    const groups = locationGroups({ state: "AM", city: ALL_CITIES }, LOCATIONS);

    expect(groups.find((group) => group.key === "city")?.lockedHint).toBe(
      "Nenhum fornecedor neste estado ainda",
    );
  });

  it("shows the city as a dropdown, like the state, even with few cities", () => {
    const groups = locationGroups({ state: "GO", city: ALL_CITIES }, LOCATIONS);

    expect(groups.find((group) => group.key === "city")?.asDropdown).toBe(true);
  });

  it("shows every city when the picked one belongs to another state", () => {
    const groups = locationGroups({ state: "SP", city: "Goiânia" }, LOCATIONS);

    expect(groups.find((group) => group.key === "city")?.value).toBe(ALL_CITIES);
  });
});

describe("locationOf", () => {
  it("keeps a city of the chosen state", () => {
    expect(locationOf({ state: "SP", city: "Campinas" }, LOCATIONS)).toEqual({
      state: "SP",
      city: "Campinas",
    });
  });

  it("drops a city left over from another state", () => {
    expect(locationOf({ state: "SP", city: "Goiânia" }, LOCATIONS)).toEqual({
      state: "SP",
      city: undefined,
    });
  });

  it("drops both when every state is chosen", () => {
    expect(locationOf({ state: ALL_STATES, city: "Goiânia" }, LOCATIONS)).toEqual({
      state: undefined,
      city: undefined,
    });
  });
});
