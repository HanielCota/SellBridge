import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { installLegacyBrowserPolyfills } from "@/lib/legacy-browser-polyfills";

const ARRAY_METHODS = ["toSorted", "toReversed", "toSpliced", "with", "findLast", "findLastIndex"];

type Saved = Map<string, PropertyDescriptor | undefined>;

function removeNativeMethods(): Saved {
  const saved: Saved = new Map();
  for (const name of ARRAY_METHODS) {
    saved.set(`Array.${name}`, Object.getOwnPropertyDescriptor(Array.prototype, name));
    Reflect.deleteProperty(Array.prototype, name);
  }
  saved.set("AbortSignal.timeout", Object.getOwnPropertyDescriptor(AbortSignal, "timeout"));
  Reflect.deleteProperty(AbortSignal, "timeout");
  return saved;
}

function restoreNativeMethods(saved: Saved): void {
  for (const name of ARRAY_METHODS) {
    Reflect.deleteProperty(Array.prototype, name);
    const descriptor = saved.get(`Array.${name}`);
    if (descriptor != null) Object.defineProperty(Array.prototype, name, descriptor);
  }
  Reflect.deleteProperty(AbortSignal, "timeout");
  const timeout = saved.get("AbortSignal.timeout");
  if (timeout != null) Object.defineProperty(AbortSignal, "timeout", timeout);
}

function native() {
  return "native";
}

describe("legacy browser polyfills", () => {
  let saved: Saved;

  beforeEach(() => {
    saved = removeNativeMethods();
    installLegacyBrowserPolyfills();
  });

  afterEach(() => {
    restoreNativeMethods(saved);
  });

  test("restores toSorted without changing the original array", () => {
    const original = [3, 1, 2];

    expect(original.toSorted((left, right) => left - right)).toEqual([1, 2, 3]);
    expect(original).toEqual([3, 1, 2]);
  });

  test("sorts like the native method when no comparator is given", () => {
    expect([10, 9, 1].toSorted(undefined)).toEqual([1, 10, 9]);
  });

  test("restores toReversed without changing the original array", () => {
    const original = [1, 2, 3];

    expect(original.toReversed()).toEqual([3, 2, 1]);
    expect(original).toEqual([1, 2, 3]);
  });

  test("restores toSpliced", () => {
    expect([1, 2, 3, 4].toSpliced(1, 2, 9)).toEqual([1, 9, 4]);
    expect([1, 2, 3].toSpliced(-1)).toEqual([1, 2]);
  });

  test("restores with and rejects an out-of-range index", () => {
    expect([1, 2, 3].with(2, 9)).toEqual([1, 2, 9]);
    expect([1, 2, 3].with(Number("-1"), 8)).toEqual([1, 2, 8]);
    expect(() => [1].with(5, 0)).toThrow(RangeError);
  });

  test("restores findLast and findLastIndex", () => {
    const values = [1, 2, 3, 4];

    expect(values.findLast((value) => value % 2 === 1)).toBe(3);
    expect(values.findLastIndex((value) => value % 2 === 1)).toBe(2);
    expect(values.findLastIndex((value) => value > 10)).toBe(-1);
  });

  test("restores AbortSignal.timeout with a TimeoutError reason", async () => {
    const signal = AbortSignal.timeout(5);

    await new Promise((resolve) => setTimeout(resolve, 30));

    expect(signal.aborted).toBe(true);
    expect(signal.reason).toMatchObject({ name: "TimeoutError" });
  });

  test("installs on browsers that also lack Object.hasOwn", () => {
    const hasOwn = Object.getOwnPropertyDescriptor(Object, "hasOwn");
    Reflect.deleteProperty(Array.prototype, "toSorted");
    Reflect.deleteProperty(Object, "hasOwn");

    try {
      installLegacyBrowserPolyfills();
    } finally {
      if (hasOwn !== undefined) Object.defineProperty(Object, "hasOwn", hasOwn);
    }

    expect([2, 1].toSorted((left, right) => left - right)).toEqual([1, 2]);
  });

  test("keeps a native method that already exists", () => {
    Object.defineProperty(Array.prototype, "toSorted", { value: native, configurable: true });

    installLegacyBrowserPolyfills();

    expect(Array.prototype.toSorted).toBe(native);
  });
});
