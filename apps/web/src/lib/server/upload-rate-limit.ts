import { rateLimitedError } from "@sellbridge/shared/errors";

/** How many uploads one account may send in a window. */
export interface UploadBudget {
  maxRequests: number;
  windowMilliseconds: number;
}

const TEN_MINUTES = 10 * 60_000;

/** Ticket messages with files (open, reply, staff reply): a busy conversation, not a flood. */
export const SUPPORT_UPLOAD_BUDGET: UploadBudget = {
  maxRequests: 30,
  windowMilliseconds: TEN_MINUTES,
};
/** Profile photo: a few tries to get the picture right. */
export const AVATAR_UPLOAD_BUDGET: UploadBudget = {
  maxRequests: 10,
  windowMilliseconds: TEN_MINUTES,
};

/** Product photos: a few products' worth of pictures in a sitting, not a scripted flood. */
export const PRODUCT_IMAGE_UPLOAD_BUDGET: UploadBudget = {
  maxRequests: 60,
  windowMilliseconds: TEN_MINUTES,
};

/** Own covers: each one is decoded and compared with the supplier's photos. */
export const OWN_COVER_UPLOAD_BUDGET: UploadBudget = {
  maxRequests: 40,
  windowMilliseconds: TEN_MINUTES,
};

/** Labels of typed sales: a morning's worth of orders, each with a try or two. */
export const RESELLER_LABEL_UPLOAD_BUDGET: UploadBudget = {
  maxRequests: 60,
  windowMilliseconds: TEN_MINUTES,
};

export interface UploadLimiter {
  /** Counts one upload for `key`; false when the budget for the window is spent. */
  take(key: string, now?: Date): boolean;
}

/**
 * A sliding window per account, kept in memory: one web instance serves the app. A restart
 * forgets the counts, which only matters for password guessing, so the sign-in limits live in
 * Redis instead (auth-rate-limit.ts); several instances would need the same here (item 32).
 */
export function createUploadLimiter(budget: UploadBudget): UploadLimiter {
  const recent = new Map<string, number[]>();
  return {
    take(key, now = new Date()) {
      const since = now.getTime() - budget.windowMilliseconds;
      const inWindow = (recent.get(key) ?? []).filter((at) => at > since);
      if (inWindow.length >= budget.maxRequests) {
        recent.set(key, inWindow);
        return false;
      }
      // Accounts whose uploads all left the window are forgotten, so the map stays small.
      for (const [other, times] of recent) {
        if (times.every((at) => at <= since)) {
          recent.delete(other);
        }
      }
      recent.set(key, [...inWindow, now.getTime()]);
      return true;
    },
  };
}

export const supportUploads = createUploadLimiter(SUPPORT_UPLOAD_BUDGET);
export const avatarUploads = createUploadLimiter(AVATAR_UPLOAD_BUDGET);
export const productImageUploads = createUploadLimiter(PRODUCT_IMAGE_UPLOAD_BUDGET);
export const ownCoverUploads = createUploadLimiter(OWN_COVER_UPLOAD_BUDGET);
export const resellerLabelUploads = createUploadLimiter(RESELLER_LABEL_UPLOAD_BUDGET);

/**
 * Refuses with 429 when the account spent its budget: before the body is read for the photo,
 * right after the size-capped form is read for support (only forms that carry files).
 */
export function assertUploadAllowed(limiter: UploadLimiter, key: string): void {
  if (limiter.take(key)) {
    return;
  }
  throw rateLimitedError(
    "Você enviou muitos arquivos em pouco tempo. Tente de novo em alguns minutos.",
  );
}
