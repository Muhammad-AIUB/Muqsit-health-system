"use client";

import { useCallback, useEffect, useRef, useState, type ComponentType } from "react";
import type { LazyModule } from "@/lib/lazyModule";
import { Loading, LoadError } from "./ListState";

// Two quiet tries more before the doctor is told anything.
const QUIET_RETRY_MS = [1_000, 3_000];
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

// A screen whose code is fetched when it is opened.
//
// ⚕️ Not `next/dynamic`, on purpose: when a download fails it THROWS, the
// nearest net is app/error.tsx, and that takes the whole app off the page — the
// prescription being written with it. Here a failure stays in the place of the
// screen that did not come, and the editor behind it is not touched.
export default function LazyScreen<P extends object>({ code, name, screenProps }: {
  code: LazyModule<ComponentType<P>>;
  /** The tab as the doctor knows it: "Could not open <name>." */
  name: string;
  screenProps: P;
}) {
  const [, redraw] = useState(0);
  const [failed, setFailed] = useState(false);
  const [trying, setTrying] = useState(false);
  const run = useRef(0);

  const open = useCallback(async (retries: number[]) => {
    const mine = ++run.current;
    setTrying(true);
    for (let i = 0; ; i++) {
      try {
        await code.load();
        if (mine === run.current) { setFailed(false); setTrying(false); redraw((n) => n + 1); }
        return;
      } catch {
        if (mine !== run.current) return;
        if (i >= retries.length) break;
        await wait(retries[i]);
        if (mine !== run.current) return;
      }
    }
    setFailed(true);
    setTrying(false);
  }, [code]);

  const stop = useCallback(() => { run.current++; }, []);
  useEffect(() => {
    if (!code.peek()) void open(QUIET_RETRY_MS);
    return stop;
  }, [code, open, stop]);

  // The connection came back: ask again without being told to.
  useEffect(() => {
    if (!failed) return;
    const again = () => void open([]);
    window.addEventListener("online", again);
    return () => window.removeEventListener("online", again);
  }, [failed, open]);

  const Screen = code.peek();
  if (Screen) return <Screen {...screenProps} />;
  if (failed) {
    return (
      <LoadError
        title={`Could not open ${name}.`}
        detail="Check your internet connection and try again. If it still does not open, reload the page."
        onRetry={() => void open([])}
        retrying={trying}
      />
    );
  }
  return <Loading label={`Opening ${name}…`} />;
}
