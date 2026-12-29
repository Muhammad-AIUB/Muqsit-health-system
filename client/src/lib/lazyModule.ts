// Code that is fetched when it is needed instead of with the first page.
//
// `import()` alone is not enough: a screen that is already here must be drawn
// at once (no flash of "Opening…"), and a download that failed must be asked for
// again rather than remembered as failed.
export interface LazyModule<T> {
  /** The module if it is here, else undefined. Never starts a download. */
  peek: () => T | undefined;
  /** The module; downloads it once. Rejects if it could not be fetched, and the next call asks again. */
  load: () => Promise<T>;
}

export function lazyModule<T>(fetchIt: () => Promise<T>): LazyModule<T> {
  let here: T | undefined;
  let pending: Promise<T> | undefined;
  return {
    peek: () => here,
    load: () => {
      pending ??= fetchIt().then(
        (m) => (here = m),
        (e) => { pending = undefined; throw e; },
      );
      return pending;
    },
  };
}

const PRELOAD_AFTER_MS = 1_500;
const PRELOAD_AGAIN_MS = 15_000;
const PRELOAD_PASSES = 5;

/**
 * Fetches the modules quietly, one after another, once the page is up. What
 * could not be fetched is asked for again a few times, then left for the moment
 * it is opened. Returns the function that stops it.
 */
export function preloadQuietly(modules: Pick<LazyModule<unknown>, "peek" | "load">[]): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout>;
  const pass = async (n: number) => {
    for (const m of modules) {
      if (stopped) return;
      if (m.peek() === undefined) await m.load().catch(() => undefined);
    }
    if (!stopped && n < PRELOAD_PASSES && modules.some((m) => m.peek() === undefined)) {
      timer = setTimeout(() => void pass(n + 1), PRELOAD_AGAIN_MS);
    }
  };
  timer = setTimeout(() => void pass(1), PRELOAD_AFTER_MS);
  return () => { stopped = true; clearTimeout(timer); };
}
