interface CacheLimits {
  /** Keys kept at once. The oldest one leaves when a new key would pass this. */
  readonly maxEntries: number;
  readonly ttlInMs: number;
}

interface Entry<TValue> {
  readonly value: Promise<TValue>;
  readonly expiresAtInMs: number;
}

/** Values kept in this process's memory, bounded in count and in age. */
export interface ExpiringCache<TValue> {
  /**
   * Returns the value kept for the key, calling `load` when there is none or it expired. Callers
   * asking for the same key meanwhile share one load, and a failed load is not kept.
   */
  read(key: string, nowInMs: number, load: () => Promise<TValue>): Promise<TValue>;
  forget(key: string): void;
}

export function createExpiringCache<TValue>(limits: CacheLimits): ExpiringCache<TValue> {
  const entries = new Map<string, Entry<TValue>>();

  function keep(key: string, entry: Entry<TValue>): void {
    // A Map lists keys in insertion order: re-adding the key makes it the newest one.
    entries.delete(key);
    entries.set(key, entry);
    if (entries.size <= limits.maxEntries) {
      return;
    }
    const oldest = entries.keys().next();
    if (oldest.done !== true) {
      entries.delete(oldest.value);
    }
  }

  async function loadAndKeep(
    key: string,
    nowInMs: number,
    load: () => Promise<TValue>,
  ): Promise<TValue> {
    const value = load();
    keep(key, { value, expiresAtInMs: nowInMs + limits.ttlInMs });
    try {
      return await value;
    } catch (error) {
      if (entries.get(key)?.value === value) {
        entries.delete(key);
      }
      throw error;
    }
  }

  return {
    read(key, nowInMs, load) {
      const kept = entries.get(key);
      if (kept !== undefined && nowInMs < kept.expiresAtInMs) {
        return kept.value;
      }
      return loadAndKeep(key, nowInMs, load);
    },
    forget(key) {
      entries.delete(key);
    },
  };
}
