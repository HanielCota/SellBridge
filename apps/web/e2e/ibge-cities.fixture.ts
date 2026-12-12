import { createCitiesLookup } from "../src/features/cities/ibge-cities.server.ts";

const citiesByState = new Map([
  [
    "MG",
    [
      { id: 3106200, nome: "Belo Horizonte" },
      { id: 3122306, nome: "Divinópolis" },
    ],
  ],
  ["SP", [{ id: 3550308, nome: "São Paulo" }]],
]);

// Keep the real lookup and response parsing while replacing the upstream response in E2E.
export const listCitiesOfState = createCitiesLookup(async (url) => {
  const state = /\/estados\/([A-Z]{2})\/municipios$/.exec(new URL(url).pathname)?.[1];
  if (state === undefined) {
    return new Response(null, { status: 404 });
  }
  return Response.json(citiesByState.get(state) ?? []);
});
