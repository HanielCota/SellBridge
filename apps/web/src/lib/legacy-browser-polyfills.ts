/**
 * Restores the few newer built-ins the client bundle calls on older browsers (iPhone Safari
 * before 16, Chrome before 110), where a missing method froze the page on load. Each one is
 * added only when the browser lacks it, so current browsers keep their native versions.
 */

function defineWhenMissing(target: object, name: string, implementation: unknown): void {
  // `in`, not `Object.hasOwn`: Safari 15.0-15.3 lacks `Object.hasOwn` too.
  if (name in target) return;
  Object.defineProperty(target, name, {
    value: implementation,
    writable: true,
    configurable: true,
    enumerable: false,
  });
}

function toIntegerOrZero(value: unknown): number {
  const number = Math.trunc(Number(value));
  return Number.isNaN(number) ? 0 : number;
}

function resolveIndex(relative: unknown, length: number): number {
  const index = toIntegerOrZero(relative);
  return index < 0 ? Math.max(length + index, 0) : Math.min(index, length);
}

type Predicate = (value: unknown, index: number, array: unknown[]) => unknown;

function installArrayMethods(): void {
  const proto = Array.prototype;

  defineWhenMissing(
    proto,
    "toSorted",
    function toSorted(this: unknown[], compare?: (left: unknown, right: unknown) => number) {
      return Array.from(this).sort(compare);
    },
  );

  defineWhenMissing(proto, "toReversed", function toReversed(this: unknown[]) {
    return Array.from(this).reverse();
  });

  defineWhenMissing(proto, "toSpliced", function toSpliced(this: unknown[], ...args: unknown[]) {
    const copy = Array.from(this);
    if (args.length === 0) return copy;
    const [start, deleteCount, ...items] = args;
    const from = resolveIndex(start, copy.length);
    const remaining = copy.length - from;
    const count =
      args.length === 1
        ? remaining
        : Math.min(Math.max(toIntegerOrZero(deleteCount), 0), remaining);
    copy.splice(from, count, ...items);
    return copy;
  });

  defineWhenMissing(
    proto,
    "with",
    function withReplacement(this: unknown[], index: number, value: unknown) {
      const copy = Array.from(this);
      const relative = toIntegerOrZero(index);
      const position = relative < 0 ? copy.length + relative : relative;
      if (position < 0 || position >= copy.length) {
        throw new RangeError(`Invalid index: ${String(index)}`);
      }
      copy[position] = value;
      return copy;
    },
  );
}

function installFindLastMethods(): void {
  const proto = Array.prototype;

  defineWhenMissing(
    proto,
    "findLast",
    function findLast(this: unknown[], predicate: Predicate, thisArg?: unknown) {
      for (let index = this.length - 1; index >= 0; index -= 1) {
        const value = this[index];
        if (predicate.call(thisArg, value, index, this)) return value;
      }
      return undefined;
    },
  );

  defineWhenMissing(
    proto,
    "findLastIndex",
    function findLastIndex(this: unknown[], predicate: Predicate, thisArg?: unknown) {
      for (let index = this.length - 1; index >= 0; index -= 1) {
        if (predicate.call(thisArg, this[index], index, this)) return index;
      }
      return -1;
    },
  );
}

function installAbortSignalTimeout(): void {
  if (typeof AbortSignal === "undefined") return;
  defineWhenMissing(AbortSignal, "timeout", function timeout(milliseconds: number) {
    const controller = new AbortController();
    setTimeout(() => {
      controller.abort(new DOMException("The operation timed out.", "TimeoutError"));
    }, milliseconds);
    return controller.signal;
  });
}

/** Installs every missing built-in. Safe to call more than once. */
export function installLegacyBrowserPolyfills(): void {
  installArrayMethods();
  installFindLastMethods();
  installAbortSignalTimeout();
}
