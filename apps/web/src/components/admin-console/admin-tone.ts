/** The few meanings a team page colors: fine, needs a look, broken, informative, nothing. */
export type AdminTone = "success" | "warning" | "danger" | "info" | "neutral";

/** Text color per tone; the 600 shades keep 4.5:1 on the light card, the 400s on graphite. */
export const ADMIN_TONE_TEXT: Readonly<Record<AdminTone, string>> = {
  success: "text-emerald-700 dark:text-emerald-400",
  warning: "text-amber-700 dark:text-amber-400",
  danger: "text-destructive",
  info: "text-sky-700 dark:text-sky-400",
  neutral: "text-foreground",
};

/** Dot color per tone. */
export const ADMIN_TONE_DOT: Readonly<Record<AdminTone, string>> = {
  success: "bg-emerald-600 dark:bg-emerald-400",
  warning: "bg-amber-500 dark:bg-amber-400",
  danger: "bg-destructive",
  info: "bg-sky-600 dark:bg-sky-400",
  neutral: "bg-muted-foreground/60",
};

/** Soft fill per tone, for a status pill. */
export const ADMIN_TONE_FILL: Readonly<Record<AdminTone, string>> = {
  success: "bg-emerald-500/12 text-emerald-800 dark:text-emerald-300",
  warning: "bg-amber-500/15 text-amber-900 dark:text-amber-300",
  danger: "bg-destructive/12 text-red-800 dark:text-red-300",
  info: "bg-sky-500/12 text-sky-900 dark:text-sky-300",
  neutral: "bg-muted text-muted-foreground",
};
