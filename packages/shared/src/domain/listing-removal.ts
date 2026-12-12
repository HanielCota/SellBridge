/** Shared by selection, request validation and the worker handling older jobs. */
const remoteRemovalRefusals = {
  mercado_livre: null,
  shopee: null,
  tiktok_shop:
    "A exclusão automática ainda não está disponível no TikTok Shop. Exclua o anúncio no painel do TikTok Shop.",
  mock: null,
} as const;

export function remoteRemovalRefusal(marketplace: keyof typeof remoteRemovalRefusals) {
  return remoteRemovalRefusals[marketplace];
}
