import { btnGhost, errBox } from "./styles";

/** Drawn IN PLACE of a list that could not be read: a failure is never shown as an
 *  empty list ("0 accounts"), which reads as if the accounts were gone. */
export function LoadFailed({ text, onRetry }: { text: string; onRetry: () => void }) {
  return (
    <div role="alert" style={{ ...errBox, display: "flex", gap: 10, alignItems: "center" }}>
      <span>{text}</span>
      <button type="button" onClick={onRetry} style={btnGhost}>Try again</button>
    </div>
  );
}
