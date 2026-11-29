/** How long a confirmation link works: a day, so a person who reads the e-mail later still can. */
export const CONFIRMATION_LINK_LIFETIME_IN_HOURS = 24;
export const CONFIRMATION_LINK_LIFETIME_IN_SECONDS = CONFIRMATION_LINK_LIFETIME_IN_HOURS * 60 * 60;

/** The lifetime as the e-mail and the profile page word it. */
export const CONFIRMATION_LINK_LIFETIME_TEXT = `${CONFIRMATION_LINK_LIFETIME_IN_HOURS} horas`;
