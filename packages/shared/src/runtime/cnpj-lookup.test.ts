import { describe, expect, it, vi } from "vitest";
import { createCnpjLookup, DEFAULT_CNPJ_LOOKUP_URL } from "./cnpj-lookup.ts";
import { logger } from "./logger.ts";

const CNPJ = "11222333000181";
const BASE_URL = "https://cnpj.example.test/api/cnpj/v1/";

function answering(status: number, body: unknown) {
  const requested: string[] = [];
  const fetchImplementation: typeof fetch = async (input) => {
    requested.push(input instanceof Request ? input.url : input.toString());
    return new Response(JSON.stringify(body), { status });
  };
  return { requested, lookUp: createCnpjLookup({ baseUrl: BASE_URL, fetchImplementation }) };
}

describe("createCnpjLookup", () => {
  it("reads an active company with its legal name", async () => {
    const { requested, lookUp } = answering(200, {
      razao_social: "CASA DAS PANELAS LTDA",
      situacao_cadastral: 2,
      descricao_situacao_cadastral: "ATIVA",
      codigo_porte: 1,
      opcao_pelo_mei: false,
    });

    const result = await lookUp(CNPJ);

    expect(requested).toEqual([`https://cnpj.example.test/api/cnpj/v1/${CNPJ}`]);
    expect(result).toEqual({
      outcome: "active",
      legalName: "CASA DAS PANELAS LTDA",
      registrationStatus: "ATIVA",
      companySize: "micro",
    });
  });

  it.each([
    { codigo_porte: 3, opcao_pelo_mei: null, size: "small" },
    { codigo_porte: 5, opcao_pelo_mei: null, size: "other" },
    { codigo_porte: 1, opcao_pelo_mei: true, size: "mei" },
    { codigo_porte: 1, opcao_pelo_mei: null, size: "unknown" },
    { codigo_porte: 0, opcao_pelo_mei: false, size: "unknown" },
    { codigo_porte: null, opcao_pelo_mei: null, size: "unknown" },
    { codigo_porte: "grande", opcao_pelo_mei: "talvez", size: "unknown" },
  ])(
    "reads size code $codigo_porte with MEI option $opcao_pelo_mei as $size",
    async ({ codigo_porte, opcao_pelo_mei, size }) => {
      const { lookUp } = answering(200, {
        razao_social: "CASA DAS PANELAS LTDA",
        situacao_cadastral: 2,
        codigo_porte,
        opcao_pelo_mei,
      });

      const result = await lookUp(CNPJ);

      expect(result).toMatchObject({ outcome: "active", companySize: size });
    },
  );

  it("reads an answer without the size fields as an unknown size", async () => {
    const { lookUp } = answering(200, {
      razao_social: "CASA DAS PANELAS LTDA",
      situacao_cadastral: 2,
    });

    const result = await lookUp(CNPJ);

    expect(result).toMatchObject({ outcome: "active", companySize: "unknown" });
  });

  it("reads a closed company as inactive", async () => {
    const { lookUp } = answering(200, {
      razao_social: "CASA DAS PANELAS LTDA",
      situacao_cadastral: 8,
      descricao_situacao_cadastral: "BAIXADA",
    });

    const result = await lookUp(CNPJ);

    expect(result).toMatchObject({ outcome: "inactive", registrationStatus: "BAIXADA" });
  });

  it("reads 404 as a CNPJ the Receita does not know", async () => {
    const { lookUp } = answering(404, { message: "CNPJ não encontrado" });

    expect(await lookUp(CNPJ)).toEqual({ outcome: "not_found" });
  });

  it("reads 400 as a CNPJ the query does not accept", async () => {
    const { lookUp } = answering(400, { message: "CNPJ inválido" });

    expect(await lookUp(CNPJ)).toEqual({ outcome: "unsupported" });
  });

  it("reads a 503 as the query being down", async () => {
    const { lookUp } = answering(503, { message: "timeout" });

    expect(await lookUp(CNPJ)).toEqual({ outcome: "unavailable" });
  });

  it("reads a rate limit as the query being down", async () => {
    const { lookUp } = answering(429, {});

    expect(await lookUp(CNPJ)).toEqual({ outcome: "unavailable" });
  });

  it("reads an answer without the expected fields as the query being down", async () => {
    const { lookUp } = answering(200, { nome: "outro formato" });

    expect(await lookUp(CNPJ)).toEqual({ outcome: "unavailable" });
  });

  it("names itself in the User-Agent so the query's bot filter lets it through", async () => {
    const userAgents: Array<string | null> = [];
    const lookUp = createCnpjLookup({
      baseUrl: BASE_URL,
      fetchImplementation: async (_input, init) => {
        userAgents.push(new Headers(init?.headers).get("user-agent"));
        return new Response(JSON.stringify({ razao_social: "CASA", situacao_cadastral: 2 }));
      },
    });

    await lookUp(CNPJ);

    expect(userAgents).toEqual([expect.stringMatching(/^SellBridge\//)]);
  });

  it("reads a network failure as the query being down", async () => {
    const lookUp = createCnpjLookup({
      baseUrl: BASE_URL,
      fetchImplementation: async () => {
        throw new TypeError("fetch failed");
      },
    });

    expect(await lookUp(CNPJ)).toEqual({ outcome: "unavailable" });
  });
});

describe("createCnpjLookup with a fallback query", () => {
  const FALLBACK_URL = "https://fallback.example.test/";
  const ACTIVE_COMPANY = {
    razao_social: "CASA DAS PANELAS LTDA",
    situacao_cadastral: 2,
    descricao_situacao_cadastral: "ATIVA",
  };

  function routing(answers: Record<string, () => Response>) {
    const requested: string[] = [];
    const fetchImplementation: typeof fetch = async (input) => {
      const url = input instanceof Request ? input.url : input.toString();
      requested.push(url);
      const host = new URL(url).host;
      const answer = answers[host];
      if (answer === undefined) {
        throw new TypeError(`unexpected host ${host}`);
      }
      return answer();
    };
    const lookUp = createCnpjLookup({
      baseUrl: BASE_URL,
      fallbackUrls: [FALLBACK_URL],
      fetchImplementation,
    });
    return { requested, lookUp };
  }

  it("asks the fallback query when the main one answers 403", async () => {
    const { requested, lookUp } = routing({
      "cnpj.example.test": () => new Response("Forbidden", { status: 403 }),
      "fallback.example.test": () => new Response(JSON.stringify(ACTIVE_COMPANY)),
    });

    const result = await lookUp(CNPJ);

    expect(requested).toEqual([
      `https://cnpj.example.test/api/cnpj/v1/${CNPJ}`,
      `https://fallback.example.test/${CNPJ}`,
    ]);
    expect(result).toMatchObject({ outcome: "active", legalName: "CASA DAS PANELAS LTDA" });
  });

  it("keeps the main query's answer when it knows the company", async () => {
    const { requested, lookUp } = routing({
      "cnpj.example.test": () => new Response(JSON.stringify(ACTIVE_COMPANY)),
    });

    const result = await lookUp(CNPJ);

    expect(requested).toHaveLength(1);
    expect(result).toMatchObject({ outcome: "active" });
  });

  it("keeps a not-found answer from the main query without asking the fallback", async () => {
    const { requested, lookUp } = routing({
      "cnpj.example.test": () => new Response("{}", { status: 404 }),
    });

    expect(await lookUp(CNPJ)).toEqual({ outcome: "not_found" });
    expect(requested).toHaveLength(1);
  });

  it("reads every query down as unavailable and logs it as an error for the team", async () => {
    const errors = vi.spyOn(logger, "error").mockImplementation(() => undefined);
    const { lookUp } = routing({
      "cnpj.example.test": () => new Response("Forbidden", { status: 403 }),
      "fallback.example.test": () => new Response("{}", { status: 503 }),
    });

    const result = await lookUp(CNPJ);

    expect(result).toEqual({ outcome: "unavailable" });
    expect(errors).toHaveBeenCalledWith("cnpj_lookup.all_sources_failed", {
      reason: expect.stringContaining("CNPJ"),
      failures: ["status_403", "status_503"],
    });
    errors.mockRestore();
  });

  it("rejects a malformed answer from the fallback query", async () => {
    const { lookUp } = routing({
      "cnpj.example.test": () => new Response("{}", { status: 503 }),
      "fallback.example.test": () => new Response("<html>not json</html>"),
    });

    expect(await lookUp(CNPJ)).toEqual({ outcome: "unavailable" });
  });

  it("moves on to the fallback query when the main one times out", async () => {
    const { lookUp } = routing({
      "cnpj.example.test": () => {
        throw new DOMException("The operation timed out.", "TimeoutError");
      },
      "fallback.example.test": () => new Response(JSON.stringify(ACTIVE_COMPANY)),
    });

    expect(await lookUp(CNPJ)).toMatchObject({ outcome: "active" });
  });

  it("falls back to Minha Receita by default when the main query is BrasilAPI", async () => {
    const requested: string[] = [];
    const lookUp = createCnpjLookup({
      baseUrl: DEFAULT_CNPJ_LOOKUP_URL,
      fetchImplementation: async (input) => {
        requested.push(input instanceof Request ? input.url : input.toString());
        return new Response("Forbidden", { status: 403 });
      },
    });

    await lookUp(CNPJ);

    expect(requested).toEqual([
      `${DEFAULT_CNPJ_LOOKUP_URL}/${CNPJ}`,
      `https://minhareceita.org/${CNPJ}`,
    ]);
  });
});
