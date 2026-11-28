const wholeNumber = new Intl.NumberFormat("pt-BR");

/** What the customers list needs to warn that it was cut. */
export interface CustomerRanking {
  /** How many accounts the ranking stopped at (the newest ones), or null when it holds all. */
  rankingLimit: number | null;
}

/**
 * The line above the customers table, only when the ranking was cut: the list would otherwise
 * read as the whole base while the oldest accounts, the likeliest to leave, are missing. The
 * counts themselves are in the tiles above, so they are not repeated here.
 */
export function rankingNotice(ranking: CustomerRanking): string | undefined {
  if (ranking.rankingLimit === null) {
    return undefined;
  }
  return `Mostrando só as ${wholeNumber.format(ranking.rankingLimit)} contas mais recentes; busque pelo nome ou e-mail para achar as outras.`;
}
