import { useCallback, useState } from "react";
import { revealPath } from "./api";
import { cn } from "./utils";

export type RevealStatus = {
  tone: "green" | "red";
  message: string;
  path?: string;
};

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error || "Unknown error");
}

export function useRevealPath() {
  const [revealStatus, setRevealStatus] = useState<RevealStatus | null>(null);

  const copyPath = useCallback(async (path: string | null | undefined, label = "path") => {
    const target = path?.trim();
    if (!target) {
      setRevealStatus({ tone: "red", message: `No ${label} is available.` });
      return false;
    }
    if (!navigator.clipboard?.writeText) {
      setRevealStatus({ tone: "red", message: `Clipboard is not available. Copy this ${label} manually.`, path: target });
      return false;
    }
    try {
      await navigator.clipboard.writeText(target);
      setRevealStatus({ tone: "green", message: `Copied ${label}.`, path: target });
      return true;
    } catch (error) {
      setRevealStatus({ tone: "red", message: `Could not copy ${label}: ${errorMessage(error)}`, path: target });
      return false;
    }
  }, []);

  const reveal = useCallback(async (path: string | null | undefined, label = "folder") => {
    const target = path?.trim();
    if (!target) {
      setRevealStatus({ tone: "red", message: `No ${label} path is available.` });
      return false;
    }
    try {
      const result = await revealPath(target);
      setRevealStatus({ tone: "green", message: `Opened ${label}.`, path: result.revealed || result.path });
      return true;
    } catch (error) {
      setRevealStatus({
        tone: "red",
        message: `Could not open ${label}: ${errorMessage(error)}. Copy the path and open it in File Explorer instead.`,
        path: target
      });
      return false;
    }
  }, []);

  return {
    copyPath,
    reveal,
    revealStatus,
    clearRevealStatus: () => setRevealStatus(null)
  };
}

export function RevealStatusMessage({ status, className }: { status: RevealStatus | null; className?: string }) {
  if (!status) return null;
  return (
    <div
      role={status.tone === "red" ? "alert" : "status"}
      className={cn(
        "rounded-md border p-3 text-sm",
        status.tone === "green" &&
          "border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-200",
        status.tone === "red" &&
          "border-red-200 bg-red-50 text-red-700 dark:border-red-800 dark:bg-red-950 dark:text-red-300",
        className
      )}
    >
      <div>{status.message}</div>
      {status.path ? (
        <div className="csv-mono mt-2 overflow-auto rounded-md bg-background/70 px-2 py-1 text-xs">{status.path}</div>
      ) : null}
    </div>
  );
}
