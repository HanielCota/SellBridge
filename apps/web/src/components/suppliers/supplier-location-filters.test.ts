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

  it("hides the city while every state is picked", () => {
    const groups = locationGroups({ state: ALL_STATES, city: "Goiânia" }, LOCATIONS);

    expect(groups.map((group) => group.key)).toEqual(["state"]);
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
