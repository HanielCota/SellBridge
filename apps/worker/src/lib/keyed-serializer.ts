/** Runs a task once every earlier task with the same key has settled. */
export type KeyedSerializer = <Result>(key: string, task: () => Promise<Result>) => Promise<Result>;

function gate() {
  let resolveGate: (() => void) | undefined;
  const opened = new Promise<void>((resolve) => {
    resolveGate = resolve;
  });
  return { opened, open: () => resolveGate?.() };
}

/**
 * Tasks that share a key run one at a time, in the order they arrive; tasks with other keys run
 * alongside them. The queue lives in this process only: the worker runs as a single container.
 */
export function createKeyedSerializer(): KeyedSerializer {
  const lastTaskByKey = new Map<string, Promise<void>>();

  return async function serialize<Result>(key: string, task: () => Promise<Result>) {
    const previous = lastTaskByKey.get(key) ?? Promise.resolve();
    // Opens only after this task ran, which itself waited for `previous`: never rejects.
    const done = gate();
    lastTaskByKey.set(key, done.opened);

    try {
      await previous;
      return await task();
    } finally {
      done.open();
      if (lastTaskByKey.get(key) === done.opened) {
        lastTaskByKey.delete(key);
      }
    }
  };
}
