import { useEffect } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { FileText, Keyboard, ListChecks, MonitorCog, Moon, Sun } from "lucide-react";
import { getHealth, getRuns, getSource } from "../lib/api";
import { workflowDestinations } from "../lib/navigation";
import { cn, openReviewCount } from "../lib/utils";
import { applyTheme, useUiStore } from "../state/uiStore";
import { Button, Badge } from "./ui";
import { ShortcutOverlay } from "./ShortcutOverlay";

export function Layout() {
  const location = useLocation();
  const theme = useUiStore((state) => state.theme);
  const runDraft = useUiStore((state) => state.runDraft);
  const setTheme = useUiStore((state) => state.setTheme);
  const setShortcutsOpen = useUiStore((state) => state.setShortcutsOpen);
  const source = useQuery({ queryKey: ["source"], queryFn: getSource });
  const health = useQuery({ queryKey: ["health"], queryFn: getHealth });
  const runs = useQuery({ queryKey: ["runs"], queryFn: getRuns, refetchInterval: 5000 });
  const lastRun = runs.data?.[0];
  const sourcePath = runDraft.sourcePath || source.data?.path || "";
  const selectedSource =
    source.data?.candidate_details?.find((candidate) => candidate.path === sourcePath) ||
    (!sourcePath || sourcePath === source.data?.path ? source.data : undefined);
  const promotedReviewRun = runs.data?.find((run) => openReviewCount(run.review_count, run.decision_counts) > 0) || null;
  const promotedReviewOpen = promotedReviewRun ? openReviewCount(promotedReviewRun.review_count, promotedReviewRun.decision_counts) : 0;
  const isReviewRoute = /\/runs\/[^/]+\/review(?:\/)?$/.test(location.pathname);
  const showPromotedReview = Boolean(promotedReviewRun && !isReviewRoute);
  const lastRunOpenReview = lastRun ? openReviewCount(lastRun.review_count, lastRun.decision_counts) : 0;
  const lastRunBadgeTone = runs.isLoading ? "neutral" : lastRunOpenReview ? "amber" : "green";
  const lastRunBadgeText = runs.isLoading
    ? "Checking runs..."
    : lastRun
      ? `Last run: ${lastRunOpenReview.toLocaleString()} open review`
      : "No runs yet";

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "?" && !event.ctrlKey && !event.metaKey && !event.altKey) {
        const target = event.target as HTMLElement | null;
        if (target?.closest("input, textarea, select")) return;
        event.preventDefault();
        setShortcutsOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [setShortcutsOpen]);

  return (
    <div className="min-h-screen bg-background">
      {!isReviewRoute ? (
        <aside className="fixed inset-y-0 left-0 z-20 hidden w-72 border-r border-border bg-card p-4 lg:flex lg:flex-col">
          <div className="flex items-center gap-3">
            <div className="relative flex h-10 w-10 items-center justify-center rounded-full border border-foreground" aria-hidden="true">
              <span className="absolute h-px w-10 bg-foreground" />
              <span className="absolute h-10 w-px bg-foreground" />
              <span className="relative z-10 h-2.5 w-2.5 rounded-full bg-signal" />
            </div>
            <div>
              <div className="font-display text-lg font-semibold">DOE Contractor Cleanup</div>
              <div className="font-mono text-[11px] uppercase text-muted-foreground">Records console · v{health.data?.version || "0.1.0"}</div>
            </div>
          </div>

          <nav aria-label="Primary workflow" className="mt-6 grid gap-2">
            <div className="px-3 font-mono text-[11px] font-medium uppercase text-muted-foreground">Workflow</div>
            {workflowDestinations.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.to === "/" || item.to === "/runs"}
                className={({ isActive }) =>
                  cn(
                    "grid grid-cols-[2rem_minmax(0,1fr)_1rem] items-center gap-2 rounded-lg border border-transparent px-3 py-2.5 text-sm transition hover:border-border hover:bg-accent hover:text-foreground",
                    isActive
                      ? "border-primary bg-primary text-primary-foreground hover:border-primary hover:bg-primary hover:text-primary-foreground"
                      : "text-muted-foreground"
                  )
                }
              >
                {({ isActive }) => (
                  <>
                    <span
                      className={cn(
                        "csv-mono grid h-7 w-7 place-items-center rounded-md border text-[11px]",
                        isActive ? "border-primary-foreground/35 bg-primary-foreground/10" : "border-border bg-background"
                      )}
                      aria-hidden="true"
                    >
                      {item.step}
                    </span>
                    <span className="min-w-0">
                      <span className="block font-semibold leading-5">{item.label}</span>
                      <span
                        className={cn(
                          "mt-0.5 block min-w-0 truncate text-xs",
                          isActive ? "text-primary-foreground/75" : "text-muted-foreground"
                        )}
                      >
                        {item.detail}
                      </span>
                    </span>
                    <item.icon className={cn("h-4 w-4", isActive ? "text-primary-foreground" : "text-muted-foreground")} aria-hidden="true" />
                  </>
                )}
              </NavLink>
            ))}
          </nav>

          {showPromotedReview && promotedReviewRun ? (
            <Link
              to={`/runs/${promotedReviewRun.id}/review`}
              className="mt-4 rounded-md border border-defer/40 bg-defer/10 p-3 text-foreground transition hover:bg-defer/15"
            >
              <div className="flex items-center gap-2 text-sm font-semibold">
                <ListChecks className="h-4 w-4" aria-hidden="true" />
                Review queue
              </div>
              <div className="mt-1 text-xs">
                {promotedReviewOpen.toLocaleString()} open pairs in {promotedReviewRun.label || promotedReviewRun.id}.
              </div>
            </Link>
          ) : null}

          <div className="mt-auto grid min-w-0 gap-4">
            <>
              <div className="min-w-0 rounded-lg border border-border bg-background p-3">
                <div className="flex items-center gap-2 text-xs font-medium uppercase text-muted-foreground">
                  <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                  Active source
                </div>
                <div className="mt-2 break-words text-sm [overflow-wrap:anywhere]" title={sourcePath}>
                  {selectedSource?.exists ? sourcePath.split(/[\\/]/).pop() : "Source CSV missing"}
                </div>
                <div className="mt-1 text-xs text-muted-foreground">
                  {selectedSource?.row_count ? `${selectedSource.row_count.toLocaleString()} rows` : "No row count"}
                </div>
                <div className="csv-mono mt-1 break-words text-xs text-muted-foreground [overflow-wrap:anywhere]">
                  SHA256 {selectedSource?.sha256 || "Unavailable"}
                </div>
                {selectedSource?.format ? (
                  <div className={cn("mt-2 text-xs", selectedSource.format.valid ? "text-emerald-700 dark:text-emerald-300" : "text-red-600")}>
                    {selectedSource.format.valid ? "Format OK" : "Format issue"}
                  </div>
                ) : null}
              </div>

              {lastRun ? (
                <Link
                  to={`/runs/${lastRun.id}/overview`}
                  className="grid min-w-0 gap-2 rounded-lg border border-border bg-background p-3 transition hover:border-foreground"
                >
                  <div className="font-mono text-[11px] font-medium uppercase text-muted-foreground">Latest output</div>
                  <div className="min-w-0 break-words text-sm font-medium [overflow-wrap:anywhere]">{lastRun.label || lastRun.id}</div>
                  <Badge tone={lastRunBadgeTone} className="w-full min-w-0 justify-center whitespace-normal text-center leading-5">
                    {lastRunBadgeText}
                  </Badge>
                </Link>
              ) : (
                <Badge tone={lastRunBadgeTone} className="w-full min-w-0 justify-center whitespace-normal text-center leading-5">
                  {lastRunBadgeText}
                </Badge>
              )}
            </>

            <div className="flex min-w-0 items-center gap-2">
              <Button
                variant="outline"
                size="icon"
                aria-label="Use light theme"
                onClick={() => setTheme("light")}
                className={cn(theme === "light" && "border-primary")}
              >
                <Sun className="h-4 w-4" />
              </Button>
              <Button
                variant="outline"
                size="icon"
                aria-label="Use dark theme"
                onClick={() => setTheme("dark")}
                className={cn(theme === "dark" && "border-primary")}
              >
                <Moon className="h-4 w-4" />
              </Button>
              <Button
                variant="outline"
                size="icon"
                aria-label="Use system theme"
                title="Use system theme"
                onClick={() => setTheme("system")}
                className={cn(theme === "system" && "border-primary")}
              >
                <MonitorCog className="h-4 w-4" />
              </Button>
              <Button variant="outline" size="icon" aria-label="Open keyboard shortcuts" onClick={() => setShortcutsOpen(true)}>
                <Keyboard className="h-4 w-4" />
              </Button>
            </div>
          </div>
        </aside>
      ) : null}

      <div className={cn(!isReviewRoute && "lg:pl-72")}>
        {!isReviewRoute ? (
          <header className="sticky top-0 z-10 border-b border-border bg-background/95 px-4 py-3 backdrop-blur lg:hidden">
            <div className="flex items-center justify-between gap-3">
              <div className="font-semibold">DOE Contractor Cleanup</div>
              <Button
                variant="outline"
                size="icon"
                aria-label="Open keyboard shortcuts"
                title="Open keyboard shortcuts"
                onClick={() => setShortcutsOpen(true)}
              >
                <Keyboard className="h-4 w-4" />
              </Button>
            </div>
            {showPromotedReview && promotedReviewRun ? (
              <Link
                to={`/runs/${promotedReviewRun.id}/review`}
                className="mt-3 flex items-center justify-between gap-3 rounded-md border border-defer/40 bg-defer/10 px-3 py-2 text-sm font-medium text-foreground"
              >
                <span className="inline-flex min-w-0 items-center gap-2">
                  <ListChecks className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span className="truncate">Review queue</span>
                </span>
                <span className="shrink-0 text-xs">{promotedReviewOpen.toLocaleString()} open</span>
              </Link>
            ) : null}
            <nav aria-label="Mobile workflow navigation" className="mt-3 grid grid-cols-2 gap-2 sm:flex sm:overflow-x-auto sm:pb-1">
              {workflowDestinations.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.to === "/" || item.to === "/runs"}
                  className={({ isActive }) =>
                    cn(
                      "grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-center gap-2 rounded-md border border-border bg-card px-3 py-2 text-sm sm:w-44 sm:shrink-0",
                      isActive && "border-primary text-primary"
                    )
                  }
                >
                  <span className="csv-mono text-[11px] text-muted-foreground" aria-hidden="true">
                    {item.step}
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate font-semibold">{item.label}</span>
                    <span className="block truncate text-xs text-muted-foreground">{item.detail}</span>
                  </span>
                </NavLink>
              ))}
            </nav>
          </header>
        ) : null}
        <main className={cn("mx-auto min-h-screen max-w-[1500px] px-4 sm:px-6 lg:px-8", isReviewRoute ? "py-3 sm:py-4" : "py-6")}>
          <Outlet />
        </main>
      </div>
      <ShortcutOverlay />
    </div>
  );
}
