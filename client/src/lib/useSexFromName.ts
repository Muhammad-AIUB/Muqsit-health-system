import { useRef } from "react";
import { sexFromTitle } from "@/lib/sex";

/**
 * Fills a Sex box from a title typed at the start of a name (`Mr` → Male,
 * `Mrs` / `Miss` / `Ms` → Female) where a patient is CREATED — one click less.
 *
 * It only ever suggests, and gives way to the doctor:
 *  - once the doctor has picked a sex themself (`pickSex`), the name never
 *    touches the box again;
 *  - a sex this hook filled is taken back (to blank) when the name stops
 *    starting with a title — typing `Mr` then `Mrinal` must not leave Male
 *    behind, a sex is never guessed.
 *
 * Use one instance per name/sex pair.
 */
export function useSexFromName(setSex: (v: string) => void) {
  const picked = useRef(false); // the doctor chose the sex themself
  const filled = useRef(false); // the box holds a sex this hook put there

  /** Call with the new text of the name box (instead of, or besides, setName). */
  const onName = (name: string) => {
    if (picked.current) return;
    const s = sexFromTitle(name);
    if (s) {
      filled.current = true;
      setSex(s);
    } else if (filled.current) {
      filled.current = false;
      setSex("");
    }
  };

  /** Call when the doctor changes the Sex box by hand. */
  const pickSex = (v: string) => {
    picked.current = true;
    filled.current = false;
    setSex(v);
  };

  /** For a form that stays mounted: forget the doctor's pick (a new patient). */
  const reset = () => {
    picked.current = false;
    filled.current = false;
  };

  return { onName, pickSex, reset };
}
