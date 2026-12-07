/** How long a confirmation link works: a day, so a person who reads the e-mail later still can. */
export const CONFIRMATION_LINK_LIFETIME_IN_HOURS = 24;
export const CONFIRMATION_LINK_LIFETIME_IN_SECONDS = CONFIRMATION_LINK_LIFETIME_IN_HOURS * 60 * 60;

/** The lifetime as the e-mail and the profile page word it. */
export const CONFIRMATION_LINK_LIFETIME_TEXT = `${CONFIRMATION_LINK_LIFETIME_IN_HOURS} horas`;

/** Under "Confira seu e-mail": where the e-mail may be, and how long its link works. */
export const CONFIRMATION_LINK_HINT = `Não chegou em 2 minutos? Olhe no spam ou na aba Promoções. O link vale por ${CONFIRMATION_LINK_LIFETIME_TEXT}.`;
