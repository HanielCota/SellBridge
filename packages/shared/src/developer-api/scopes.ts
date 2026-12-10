import { z } from "zod";

/**
 * What a developer key may read, across every organization, plus `links:create`, the one thing it
 * may create: an entry link (decision of 25/11/2026). The developer ticks them one by
 * one when creating the key. `buyers:personal` adds the buyer's shipping address to orders and is
 * never ticked by default (decision of 25/11/2026).
 */
export const DEVELOPER_SCOPES = [
  "organizations:read",
  "stores:read",
  "listings:read",
  "orders:read",
  "buyers:personal",
  "financials:read",
  "suppliers:read",
  "catalog:read",
  "support:read",
  "links:create",
  "store-setups:create",
  "store-setups:read",
  "accounts:link",
  "stores:connect",
  "store-setups:auto",
  "webhooks:manage",
] as const;

export const developerScopeSchema = z.enum(DEVELOPER_SCOPES);
export type DeveloperScope = z.infer<typeof developerScopeSchema>;

export const DEVELOPER_SCOPE_LABELS: Record<DeveloperScope, string> = {
  "organizations:read": "Organizações, planos e assinaturas",
  "stores:read": "Lojas conectadas",
  "listings:read": "Anúncios",
  "orders:read": "Pedidos, itens e lucro (comprador só com o nome)",
  "buyers:personal": "Endereço de entrega dos compradores",
  "financials:read": "Resumo financeiro por período",
  "suppliers:read": "Fornecedores, produtos e estoque",
  "catalog:read": "Catálogo",
  "support:read":
    "Chamados de suporte (as mensagens podem ter dados pessoais que o comprador colou)",
  "links:create": "Criar links que levam uma pessoa ao SellBridge com produtos já escolhidos",
  "store-setups:create": "Enviar planos da Loja Pronta para aprovação",
  "store-setups:read": "Acompanhar os planos da Loja Pronta desta chave",
  "accounts:link": "Criar ou ligar contas de alunas da Loja Pronta e registrar o aceite dos termos",
  "stores:connect": "Ligar a loja Shopee de uma aluna da Loja Pronta",
  "store-setups:auto":
    "Montar e publicar a loja de uma aluna sem aprovação, com a autorização dela",
  "webhooks:manage": "Receber avisos do SellBridge num endereço do parceiro",
};

/**
 * What only the Loja Pronta partner key needs: it creates accounts and publishes for them, so it
 * is never ticked by default (contract docs/marketplaces/loja-pronta-automatic-flow.md).
 */
export const PARTNER_SCOPES: readonly DeveloperScope[] = [
  "accounts:link",
  "stores:connect",
  "store-setups:auto",
  "webhooks:manage",
];

/** The one scope that creates something (an entry link); never ticked by default. */
export const ENTRY_LINK_SCOPE: DeveloperScope = "links:create";

/** Personal buyer data only makes sense on top of orders, so it is refused alone. */
export const PERSONAL_DATA_SCOPE: DeveloperScope = "buyers:personal";
export const PERSONAL_DATA_REQUIRES: DeveloperScope = "orders:read";

/** Ticked when the form opens: every read but the buyer's personal data, and no entry links. */
export const DEFAULT_DEVELOPER_SCOPES: readonly DeveloperScope[] = DEVELOPER_SCOPES.filter(
  (scope) =>
    scope !== PERSONAL_DATA_SCOPE &&
    scope !== ENTRY_LINK_SCOPE &&
    !scope.startsWith("store-setups:") &&
    !PARTNER_SCOPES.includes(scope),
);

/** The scopes of a key, without repeats; personal data without orders is refused. */
export const developerScopesSchema = z
  .array(developerScopeSchema)
  .min(1, "Escolha pelo menos um tipo de informação")
  .max(DEVELOPER_SCOPES.length * 2)
  .transform((scopes) => [...new Set(scopes)])
  .refine(
    (scopes) => !scopes.includes(PERSONAL_DATA_SCOPE) || scopes.includes(PERSONAL_DATA_REQUIRES),
    { message: "O endereço de entrega só vem junto com os pedidos: marque também “Pedidos”." },
  );

/** Drops anything stored that is no longer a known scope, instead of failing the request. */
export function knownDeveloperScopes(scopes: readonly string[]): DeveloperScope[] {
  return scopes.flatMap((scope) => {
    const parsed = developerScopeSchema.safeParse(scope);
    return parsed.success ? [parsed.data] : [];
  });
}
