/** A retry leaves out what Shopee banned: said apart, with what to do instead. */
export function bannedLeftOutOfRetry(count: number): string {
  if (count === 1) {
    return "1 publicação bloqueada pela Shopee ficou de fora. Para vender de novo, exclua a publicação e publique de novo.";
  }
  return `${count} publicações bloqueadas pela Shopee ficaram de fora. Para vender de novo, exclua as publicações e publique de novo.`;
}
