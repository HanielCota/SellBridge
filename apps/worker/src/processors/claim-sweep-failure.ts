import {
  isAppPermissionMissing,
  isMarketplaceAuthError,
  isMarketplaceError,
} from "@sellbridge/marketplaces";

const FORBIDDEN_STATUS = 403;

// Mercado Livre's "Permissões funcionais" page: claims need "Comunicação pré e pós-venda" or
// "Vendas e envios", and the permissions enter the grant the seller gives when connecting.
const PERMISSION_MISSING_REASON =
  'O Mercado Livre recusou (erro 403, "At least one policy returned UNAUTHORIZED") porque o aplicativo do SellBridge está sem a permissão de reclamações para esta loja. No painel de desenvolvedor do Mercado Livre, ligue no aplicativo a permissão "Comunicação pré e pós-venda" ou "Vendas e envios" com leitura e escrita; depois, o lojista conecta a loja de novo em Lojas.';

const ACCESS_LOST_REASON =
  "O Mercado Livre não aceitou mais o acesso da loja. O SellBridge tenta renovar sozinho; se continuar, o lojista precisa conectar a loja de novo em Lojas.";

// Causes listed on Mercado Livre's "Erro 403" page that depend on the store, not on the app:
// the app-wide ones (scopes, IP list, blocked app) would refuse every store at once.
const FORBIDDEN_REASON =
  "O Mercado Livre recusou (erro 403) a leitura das reclamações desta loja. Pelo manual dele, isso acontece quando a conta da loja está inativa ou suspensa, quando a validação de dados da conta não foi concluída ou quando o acesso foi dado por um usuário que não é o dono da conta. As palavras exatas do Mercado Livre estão no aviso da mesma hora sobre a consulta recusada.";

/**
 * Why a store's claims could not be read, in words the team can act on. It becomes the reason
 * shown on the Problemas page, which otherwise only says that the reading failed.
 */
export function claimSweepFailureReason(error: unknown): string {
  if (isMarketplaceAuthError(error)) {
    return ACCESS_LOST_REASON;
  }
  if (isAppPermissionMissing(error)) {
    return PERMISSION_MISSING_REASON;
  }
  if (isMarketplaceError(error) && error.details.status === FORBIDDEN_STATUS) {
    return FORBIDDEN_REASON;
  }
  if (isMarketplaceError(error) && typeof error.details.status === "number") {
    return `O Mercado Livre respondeu com erro ${error.details.status} ao ler as reclamações desta loja: ${error.message}`;
  }
  const message = error instanceof Error ? error.message : String(error);
  return `As reclamações desta loja não foram lidas: ${message}`;
}
