import { z } from "zod";
import type { CnpjLookupResult, CompanySize } from "../domain/supplier-approval.ts";
import { logger } from "./logger.ts";

/**
 * BrasilAPI's company endpoint (https://brasilapi.com.br/docs#tag/CNPJ, read 18/11/2026): free,
 * no key, served from the Receita's monthly open data through Minha Receita. No published rate
 * limit and no service level, so every failure counts as "down" and is retried later.
 */
export const DEFAULT_CNPJ_LOOKUP_URL = "https://brasilapi.com.br/api/cnpj/v1";
/**
 * Minha Receita (https://docs.minhareceita.org, read 02/12/2026): the free query BrasilAPI's
 * company data comes from, with the same field names, no key and no usage limit. No service
 * level either, so it is only asked when BrasilAPI is down.
 */
const FALLBACK_CNPJ_LOOKUP_URL = "https://minhareceita.org";
/** BrasilAPI itself gives up after 5 seconds and answers 503. */
const LOOKUP_TIMEOUT_IN_MS = 6000;
/** 2 = ATIVA; 1 nula, 3 suspensa, 4 inapta, 8 baixada. */
const ACTIVE_REGISTRATION = 2;
/** Shown to the team in Problemas; the supplier stays pending and the check runs again. */
const ALL_SOURCES_FAILED_REASON =
  "A consulta do CNPJ na Receita não respondeu (BrasilAPI e Minha Receita). O fornecedor segue em análise e o sistema tenta de novo sozinho.";
const MAX_RESPONSE_TEXT_LENGTH = 300;
/**
 * BrasilAPI sits behind Vercel's bot filter, which denies Node's default "node" User-Agent with
 * a 403 before the API runs (BrasilAPI issue 826, confirmed by a maintainer on 09/08/2026).
 */
const LOOKUP_USER_AGENT = "SellBridge/1.0 (supplier CNPJ check)";

/**
 * "Porte da empresa" in the Receita's open CNPJ data layout (cnpj-metadados.pdf, read
 * 21/11/2026): 00 não informado, 01 micro empresa, 03 empresa de pequeno porte, 05 demais.
 */
const COMPANY_SIZE_BY_CODE: ReadonlyMap<number, CompanySize> = new Map([
  [1, "micro"],
  [3, "small"],
  [5, "other"],
]);

const companySchema = z.object({
  razao_social: z.string().trim().min(1).max(MAX_RESPONSE_TEXT_LENGTH),
  situacao_cadastral: z.coerce.number().int(),
  descricao_situacao_cadastral: z.string().trim().max(MAX_RESPONSE_TEXT_LENGTH).nullish(),
  // Every field but the CNPJ may come blank (Minha Receita's data dictionary): an odd value
  // reads as "not informed" instead of losing the whole answer.
  codigo_porte: z
    .unknown()
    .optional()
    .transform((value) => (typeof value === "number" && Number.isInteger(value) ? value : null)),
  /** "S"/"N"/blank in the Receita's Simples file, as true/false/null. */
  opcao_pelo_mei: z
    .unknown()
    .optional()
    .transform((value) => (typeof value === "boolean" ? value : null)),
});

const MICRO_COMPANY_CODE = 1;

/**
 * An MEI is a micro company that opted into the MEI. A micro company whose MEI option is blank
 * may be an MEI the Simples data has not caught yet, so only an explicit "N" makes it a micro.
 */
function companySizeOf(company: z.infer<typeof companySchema>): CompanySize {
  if (company.opcao_pelo_mei === true) {
    return "mei";
  }
  if (company.codigo_porte == null) {
    return "unknown";
  }
  if (company.codigo_porte === MICRO_COMPANY_CODE && company.opcao_pelo_mei !== false) {
    return "unknown";
  }
  return COMPANY_SIZE_BY_CODE.get(company.codigo_porte) ?? "unknown";
}

export type CnpjLookup = (cnpj: string) => Promise<CnpjLookupResult>;

interface CnpjLookupOptions {
  readonly baseUrl: string;
  /**
   * Queries asked, in order, when the main one is down. Defaults to Minha Receita when the main
   * query is BrasilAPI, and to none when a test points the main query to a local stand-in.
   */
  readonly fallbackUrls?: readonly string[];
  readonly fetchImplementation?: typeof fetch;
}

/** Why one query gave no usable answer; logged without the CNPJ or any company data. */
type SourceFailure = `status_${number}` | "timeout" | "unreachable" | "unexpected_body";

type SourceAnswer =
  | { readonly kind: "answered"; readonly result: CnpjLookupResult }
  | { readonly kind: "failed"; readonly failure: SourceFailure };

async function readCompany(response: Response): Promise<SourceAnswer> {
  const parsed = companySchema.safeParse(await response.json().catch(() => null));
  if (!parsed.success) {
    return { kind: "failed", failure: "unexpected_body" };
  }
  const company = parsed.data;
  return {
    kind: "answered",
    result: {
      outcome: company.situacao_cadastral === ACTIVE_REGISTRATION ? "active" : "inactive",
      legalName: company.razao_social,
      registrationStatus:
        company.descricao_situacao_cadastral ?? String(company.situacao_cadastral),
      companySize: companySizeOf(company),
    },
  };
}

function failureOf(error: unknown): SourceFailure {
  if (error instanceof DOMException && error.name === "TimeoutError") {
    return "timeout";
  }
  return "unreachable";
}

async function askSource(
  fetchImplementation: typeof fetch,
  baseUrl: string,
  cnpj: string,
): Promise<SourceAnswer> {
  try {
    const response = await fetchImplementation(`${baseUrl}/${encodeURIComponent(cnpj)}`, {
      headers: { accept: "application/json", "user-agent": LOOKUP_USER_AGENT },
      signal: AbortSignal.timeout(LOOKUP_TIMEOUT_IN_MS),
    });
    if (response.status === 404) {
      return { kind: "answered", result: { outcome: "not_found" } };
    }
    if (response.status === 400) {
      return { kind: "answered", result: { outcome: "unsupported" } };
    }
    if (!response.ok) {
      return { kind: "failed", failure: `status_${response.status}` };
    }
    return await readCompany(response);
  } catch (error) {
    return { kind: "failed", failure: failureOf(error) };
  }
}

function withoutTrailingSlash(url: string): string {
  return url.replace(/\/+$/, "");
}

function sourcesOf(options: CnpjLookupOptions): readonly string[] {
  const baseUrl = withoutTrailingSlash(options.baseUrl);
  const defaultFallbacks = baseUrl === DEFAULT_CNPJ_LOOKUP_URL ? [FALLBACK_CNPJ_LOOKUP_URL] : [];
  const fallbackUrls = options.fallbackUrls ?? defaultFallbacks;
  return [baseUrl, ...fallbackUrls.map(withoutTrailingSlash)];
}

/**
 * Asks the public CNPJ queries about one company, moving to the next one while a query is down.
 * Never throws: when every query times out, fails or answers something unexpected, the result
 * is `unavailable` and the failure is logged as an error so the team sees it in Problemas.
 */
export function createCnpjLookup(options: CnpjLookupOptions): CnpjLookup {
  const fetchImplementation = options.fetchImplementation ?? fetch;
  const sources = sourcesOf(options);
  return async function lookUpCnpj(cnpj) {
    const failures: SourceFailure[] = [];
    for (const [index, baseUrl] of sources.entries()) {
      const answer = await askSource(fetchImplementation, baseUrl, cnpj);
      if (answer.kind === "answered") {
        return answer.result;
      }
      failures.push(answer.failure);
      logger.warn("cnpj_lookup.source_failed", { source: index, failure: answer.failure });
    }
    logger.error("cnpj_lookup.all_sources_failed", { reason: ALL_SOURCES_FAILED_REASON, failures });
    return { outcome: "unavailable" };
  };
}

/** `CNPJ_LOOKUP_URL`: BrasilAPI unless a test points it to a local stand-in. */
export const cnpjLookupUrlEnvironmentSchema = z
  .url({ protocol: /^https?$/ })
  .default(DEFAULT_CNPJ_LOOKUP_URL);
