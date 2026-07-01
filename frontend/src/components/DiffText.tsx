import DiffMatchPatch from "diff-match-patch";
import { asText } from "../lib/utils";

const dmp = new DiffMatchPatch();

export function DiffText({ left, right, side }: { left: unknown; right: unknown; side: "left" | "right" }) {
  const leftText = asText(left);
  const rightText = asText(right);
  const displayText = side === "left" ? leftText : rightText;
  if (!displayText) return <span className="text-muted-foreground">Missing</span>;
  const diffs = dmp.diff_main(leftText, rightText);
  dmp.diff_cleanupSemantic(diffs);
  return (
    <>
      {diffs
        .filter(([op]) => (side === "left" ? op !== 1 : op !== -1))
        .map(([op, text], index) => {
          const className = op === 1 ? "diff-insert rounded-sm px-0.5" : op === -1 ? "diff-delete rounded-sm px-0.5" : "";
          return (
            <span key={`${text}-${index}`} className={className}>
              {text}
            </span>
          );
        })}
    </>
  );
}
