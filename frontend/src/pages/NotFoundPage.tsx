import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, ArrowRight, FileText } from "lucide-react";
import { Link, useLocation } from "react-router-dom";
import { Badge, Card, PageHeader, StatusPanel, buttonClass } from "../components/ui";
import { getRuns } from "../lib/api";
import { workflowDestinations } from "../lib/navigation";
import { cn, openReviewCount } from "../lib/utils";

export function NotFoundPage() {
  const location = useLocation();
  const runs = useQuery({ queryKey: ["runs"], queryFn: getRuns, retry: false });
  const requestedAddress = `${location.pathname}${location.search}${location.hash}`;
  const latestRun = runs.data?.[0];
  const latestOpenReview = latestRun ? openReviewCount(latestRun.review_count, latestRun.decision_counts) : 0;

  return (
    <div className="reveal-stagger grid gap-6">
      <PageHeader
        eyebrow="Route recovery"
        title="Route not found"
        description="This address is not one of the DOE Contractor Cleanup screens. Use the workflow map below to return to a known area without losing the requested address."
        meta={<Badge tone="amber">No route matched</Badge>}
      />

      <StatusPanel
        tone="amber"
        title={
          <span className="inline-flex items-center gap-2">
            <AlertTriangle className="h-4 w-4" aria-hidden="true" />
            Requested address
          </span>
        }
      >
        <code className="csv-mono block min-w-0 break-words rounded-md border border-defer/30 bg-background/70 px-2 py-1 text-xs [overflow-wrap:anywhere]">
          {requestedAddress}
        </code>
      </StatusPanel>

      <section aria-label="Recovery destinations" className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        {workflowDestinations.map((item) => (
          <Link
            key={item.to}
            to={item.to}
            className="group grid min-w-0 grid-cols-[2.25rem_minmax(0,1fr)_auto] gap-3 rounded-lg border border-border bg-card p-4 text-card-foreground transition hover:border-foreground hover:bg-accent"
          >
            <span className="csv-mono grid h-9 w-9 place-items-center rounded-md border border-border bg-background text-xs text-muted-foreground">
              {item.step}
            </span>
            <span className="min-w-0">
              <span className="flex min-w-0 items-center gap-2 font-semibold">
                <item.icon className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span className="min-w-0 break-words [overflow-wrap:anywhere]">{item.label}</span>
              </span>
              <span className="mt-1 block min-w-0 break-words text-sm leading-6 text-muted-foreground [overflow-wrap:anywhere]">
                {item.detail}
              </span>
            </span>
            <ArrowRight className="mt-1 h-4 w-4 shrink-0 text-muted-foreground transition group-hover:translate-x-0.5 group-hover:text-foreground" aria-hidden="true" />
          </Link>
        ))}
      </section>

      <Card className="p-5">
        <div className="flex flex-col justify-between gap-4 md:flex-row md:items-start">
          <div className="flex min-w-0 gap-3">
            <div className="grid h-10 w-10 shrink-0 place-items-center rounded-lg border border-border bg-background">
              <FileText className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h2 className="font-semibold">Latest output shortcut</h2>
              <p className="mt-1 break-words text-sm leading-6 text-muted-foreground [overflow-wrap:anywhere]">
                {runs.isLoading
                  ? "Checking for generated run folders."
                  : latestRun
                    ? "Open the newest run if the stale address was meant to inspect generated artifacts or review work."
                    : "No generated run folders were returned by the API."}
              </p>
              {latestRun ? (
                <div className="mt-3 flex min-w-0 flex-wrap items-center gap-2">
                  <Badge tone={latestRun.status === "complete" ? "green" : latestRun.status === "running" ? "amber" : "red"}>
                    {latestRun.status}
                  </Badge>
                  <Badge tone={latestOpenReview ? "amber" : "green"}>{latestOpenReview.toLocaleString()} open review</Badge>
                  <span className="csv-mono min-w-0 break-words text-xs text-muted-foreground [overflow-wrap:anywhere]">
                    {latestRun.label || latestRun.id}
                  </span>
                </div>
              ) : null}
              {runs.error ? (
                <p className="mt-3 break-words text-sm text-danger [overflow-wrap:anywhere]">{runs.error.message}</p>
              ) : null}
            </div>
          </div>
          <div className="flex shrink-0 flex-wrap gap-2">
            {latestRun ? (
              <>
                <Link to={`/runs/${latestRun.id}/overview`} className={buttonClass({ variant: "outline" })}>
                  Open latest output
                </Link>
                <Link
                  to={`/runs/${latestRun.id}/workbench`}
                  className={cn(buttonClass({ variant: latestOpenReview ? "primary" : "secondary" }), !latestOpenReview && "text-foreground")}
                >
                  Open workbench
                </Link>
              </>
            ) : (
              <Link to="/run" className={buttonClass({ variant: "outline" })}>
                Start a run
              </Link>
            )}
          </div>
        </div>
      </Card>
    </div>
  );
}
