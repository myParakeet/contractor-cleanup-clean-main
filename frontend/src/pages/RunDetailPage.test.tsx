import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RunDetailPage } from "./RunDetailPage";

const run = {
  id: "20260604_full_sample_current_dataset_dedupe",
  label: "full_sample",
  timestamp: "20260604",
  status: "complete",
  source_file: "data/raw/current_dataset/full.csv",
  source_filename: "full.csv",
  source_sha256: "222222222222abcdef",
  source_encoding: "utf-8",
  source_row_count: 4176,
  clean_row_count: 3818,
  review_count: 398,
  auto_duplicate_edges: 406,
  match_edge_count: 825,
  auto_merge_percent: 49.2,
  review_percent: 9.5,
  warnings_count: 6,
  warnings: [],
  review_decisions_count: 6,
  decision_counts: { merge: 4, separate: 2 },
  last_modified: "2026-06-04T00:00:00",
  path: "C:\\project\\outputs\\20260604_full_sample_current_dataset_dedupe",
  validation_report: "# Validation\n\n- Command checked"
};

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="current-path">{location.pathname}</div>;
}

function renderPage(initialPath = `/runs/${run.id}/overview`) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[initialPath]}>
        <Routes>
          <Route path="/runs/:runId/:tab?" element={<RunDetailPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

function renderPageWithLocationProbe(initialPath = `/runs/${run.id}/overview`) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[initialPath]}>
        <Routes>
          <Route
            path="/runs/:runId/:tab?"
            element={
              <>
                <RunDetailPage />
                <LocationProbe />
              </>
            }
          />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("RunDetailPage", () => {
  it("redirects stale review-workbench tab URLs to the current workbench tab", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes(`/api/runs/${run.id}/review-workbench`)) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                run_id: run.id,
                summary: run,
                review_total: 398,
                review_open: 392,
                review_decided: 6,
                saved_decisions: 6,
                bulk_ready_open: 0,
                lanes: [],
                conflict_flags: [],
                reason_counts: [],
                open_reason_counts: [],
                cluster_workload: {
                  total_clusters: 0,
                  review_clusters: 0,
                  multi_record_clusters: 0,
                  largest_cluster_size: 0,
                  status_counts: [],
                  largest_clusters: []
                }
              }),
              { status: 200, headers: { "Content-Type": "application/json" } }
            )
          );
        }
        if (url.includes(`/api/runs/${run.id}`)) {
          return Promise.resolve(
            new Response(JSON.stringify(run), { status: 200, headers: { "Content-Type": "application/json" } })
          );
        }
        return Promise.resolve(new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } }));
      })
    );

    renderPageWithLocationProbe(`/runs/${run.id}/review-workbench`);

    await waitFor(() => {
      expect(screen.getByTestId("current-path").textContent).toBe(`/runs/${run.id}/workbench`);
    });
    expect(await screen.findByText("Review workbench")).toBeTruthy();
  });

  it("shows valid run-section destinations instead of silently redirecting unknown tabs", async () => {
    const fetchMock = vi.fn(() =>
      Promise.resolve(new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } }))
    );
    vi.stubGlobal("fetch", fetchMock);

    renderPageWithLocationProbe(`/runs/${run.id}/artifact-map`);

    expect(await screen.findByText("Run section not found")).toBeTruthy();
    expect(screen.getAllByText(`/runs/${run.id}/artifact-map`).length).toBeGreaterThan(0);
    expect(screen.getByTestId("current-path").textContent).toBe(`/runs/${run.id}/artifact-map`);
    expect(screen.getByRole("link", { name: /Open overview/i }).getAttribute("href")).toBe(`/runs/${run.id}/overview`);
    expect(screen.getByRole("link", { name: /Workbench/i }).getAttribute("href")).toBe(`/runs/${run.id}/workbench`);
    expect(screen.getByRole("link", { name: /Clean contractors/i }).getAttribute("href")).toBe(`/runs/${run.id}/clean`);
    expect(screen.getByRole("link", { name: /Output history/i }).getAttribute("href")).toBe("/runs");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("groups generated artifacts into auditable lanes", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes(`/api/runs/${run.id}/artifacts`)) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                run_id: run.id,
                artifacts: [
                  {
                    name: "final_unique_contractors.csv",
                    path: `${run.path}\\final_unique_contractors.csv`,
                    kind: "csv",
                    size_bytes: 4096,
                    row_count: 3812,
                    last_modified: "2026-06-04T10:15:00",
                    description: "Final unique contractor rows after approved review decisions are applied."
                  },
                  {
                    name: "review_queue.csv",
                    path: `${run.path}\\review_queue.csv`,
                    kind: "csv",
                    size_bytes: 2048,
                    row_count: 398,
                    last_modified: "2026-06-04T10:10:00",
                    description: "Pairs that need a human decision before they should be merged or separated."
                  },
                  {
                    name: "match_edges.csv",
                    path: `${run.path}\\match_edges.csv`,
                    kind: "csv",
                    size_bytes: 8192,
                    row_count: 825,
                    last_modified: "2026-06-04T10:05:00",
                    description: "All candidate pairs scored and classified by the pipeline."
                  },
                  {
                    name: "splink_current_dataset.yml",
                    path: `${run.path}\\splink_current_dataset.yml`,
                    kind: "yml",
                    size_bytes: 512,
                    row_count: null,
                    last_modified: "2026-06-04T10:00:00",
                    description: "Copy of the matching configuration used by this run."
                  }
                ]
              }),
              { status: 200, headers: { "Content-Type": "application/json" } }
            )
          );
        }
        if (url.includes(`/api/runs/${run.id}`)) {
          return Promise.resolve(
            new Response(JSON.stringify(run), { status: 200, headers: { "Content-Type": "application/json" } })
          );
        }
        return Promise.resolve(new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } }));
      })
    );

    renderPage();

    expect(await screen.findByText("Artifact map")).toBeTruthy();
    const runSections = screen.getByLabelText("Run sections");
    expect(runSections.textContent).toContain("Overview");
    expect(runSections.textContent).toContain("criteria lanes");
    expect(runSections.textContent).toContain("draft CSV rows");
    expect(runSections.textContent).toContain("392 open pairs");
    expect(runSections.querySelector('a[aria-current="page"]')?.textContent).toContain("Overview");
    expect(screen.getByText("Primary handoff")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Filter artifact lane: Handoff" }).textContent).toContain("1");
    expect(screen.getByRole("button", { name: "Filter artifact lane: Review" }).textContent).toContain("1");
    expect(screen.getByRole("button", { name: "Filter artifact lane: Audit" }).textContent).toContain("1");
    expect(screen.getByRole("button", { name: "Filter artifact lane: Config" }).textContent).toContain("1");
    expect(screen.getByText("Preview handoff").closest("a")?.getAttribute("href")).toBe(
      `/runs/${run.id}/artifacts/final_unique_contractors.csv`
    );
    expect(screen.getByRole("button", { name: "Open primary handoff folder" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Copy primary handoff path" })).toBeTruthy();

    await userEvent.click(screen.getByRole("button", { name: "Filter artifact lane: Audit" }));

    expect(screen.getByRole("button", { name: "Filter artifact lane: Audit" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getAllByText("match_edges.csv").length).toBeGreaterThan(0);
    expect(screen.queryByText("review_queue.csv")).toBeNull();
    expect(screen.queryByText("splink_current_dataset.yml")).toBeNull();
    expect(screen.getAllByRole("link", { name: "Preview match_edges.csv" }).length).toBeGreaterThan(0);
    const matchEdgeFileActions = document.querySelector('summary[aria-label="File actions for match_edges.csv"]') as HTMLElement;
    expect(matchEdgeFileActions).toBeTruthy();
    expect(matchEdgeFileActions.closest("details")?.hasAttribute("open")).toBe(false);

    await userEvent.click(matchEdgeFileActions);

    expect(matchEdgeFileActions.closest("details")?.hasAttribute("open")).toBe(true);
    expect(screen.getAllByRole("button", { name: "Open folder for match_edges.csv" }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole("button", { name: "Copy path for match_edges.csv" }).length).toBeGreaterThan(0);

    await userEvent.click(screen.getByRole("button", { name: "Show all generated artifacts" }));

    expect(screen.getAllByText("review_queue.csv").length).toBeGreaterThan(0);
  });

  it("shows artifact inventory failures with a retry action", async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes(`/api/runs/${run.id}/artifacts`)) {
        return Promise.resolve(
          new Response(JSON.stringify({ detail: "Could not read generated artifact inventory." }), {
            status: 500,
            headers: { "Content-Type": "application/json" }
          })
        );
      }
      if (url.includes(`/api/runs/${run.id}`)) {
        return Promise.resolve(
          new Response(JSON.stringify(run), { status: 200, headers: { "Content-Type": "application/json" } })
        );
      }
      return Promise.resolve(new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } }));
    });
    vi.stubGlobal("fetch", fetchMock);

    renderPage();

    expect(await screen.findByText("Artifact inventory unavailable")).toBeTruthy();
    expect(screen.getByText("Could not read generated artifact inventory.")).toBeTruthy();

    await userEvent.click(screen.getByRole("button", { name: "Retry inventory" }));

    await waitFor(() => {
      const artifactCalls = fetchMock.mock.calls.filter(([url]) => String(url).includes(`/api/runs/${run.id}/artifacts`));
      expect(artifactCalls.length).toBeGreaterThanOrEqual(2);
    });
  });

  it("renders validation report tables and commands as structured content", async () => {
    const runWithReport = {
      ...run,
      validation_report:
        "# Validation Report\n\n## Output Counts\n\n| Metric | Value |\n| --- | ---: |\n| clean_contractors rows | 3818 |\n\n## Command\n\n```powershell\npython -m contractor_cleanup dedupe-current\n```"
    };

    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes(`/api/runs/${run.id}/artifacts`)) {
          return Promise.resolve(
            new Response(JSON.stringify({ run_id: run.id, artifacts: [] }), {
              status: 200,
              headers: { "Content-Type": "application/json" }
            })
          );
        }
        if (url.includes(`/api/runs/${run.id}`)) {
          return Promise.resolve(
            new Response(JSON.stringify(runWithReport), { status: 200, headers: { "Content-Type": "application/json" } })
          );
        }
        return Promise.resolve(new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } }));
      })
    );

    renderPage();

    expect(await screen.findByRole("table")).toBeTruthy();
    expect(screen.getByText("Metric")).toBeTruthy();
    expect(screen.getByText("clean_contractors rows")).toBeTruthy();
    expect(screen.getByText("python -m contractor_cleanup dedupe-current")).toBeTruthy();
    expect(screen.queryByText("| Metric | Value |")).toBeNull();
  });

  it("puts blocker actions directly in the readiness gate", async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes(`/api/runs/${run.id}/artifacts`)) {
        return Promise.resolve(
          new Response(JSON.stringify({ run_id: run.id, artifacts: [] }), {
            status: 200,
            headers: { "Content-Type": "application/json" }
          })
        );
      }
      if (url.includes(`/api/runs/${run.id}`)) {
        return Promise.resolve(
          new Response(JSON.stringify(run), { status: 200, headers: { "Content-Type": "application/json" } })
        );
      }
      if (url === "/api/reveal") {
        void init;
        return Promise.resolve(
          new Response(
            JSON.stringify({
              path: `${run.path}\\validation_report.md`,
              revealed: run.path
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }
      return Promise.resolve(new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } }));
    });
    vi.stubGlobal("fetch", fetchMock);

    renderPage();

    expect(await screen.findByText("Open review work remains")).toBeTruthy();
    expect(screen.getByText(run.source_sha256)).toBeTruthy();
    expect(screen.getByText("392 review pairs still need Merge or Separate decisions.")).toBeTruthy();
    expect((screen.getByRole("link", { name: /Open review workbench/i }) as HTMLAnchorElement).getAttribute("href")).toBe(
      `/runs/${run.id}/workbench`
    );
    expect((screen.getByRole("link", { name: /Inspect clean draft/i }) as HTMLAnchorElement).getAttribute("href")).toBe(
      `/runs/${run.id}/clean`
    );

    await userEvent.click(screen.getByRole("button", { name: /Open validation report/i }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/reveal",
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({ path: `${run.path}\\validation_report.md` })
        })
      );
    });
    expect(await screen.findByText("Opened validation report folder.")).toBeTruthy();
  });

  it("keeps the review tab focused on the review workbench instead of overview chrome", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes(`/api/runs/${run.id}/review-queue`)) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                total: 0,
                page: 1,
                page_size: 5000,
                columns: ["edge_id", "unique_id_l", "unique_id_r", "decision_reason"],
                rows: [],
                decisions: {}
              }),
              { status: 200, headers: { "Content-Type": "application/json" } }
            )
          );
        }
        if (url.includes(`/api/runs/${run.id}`)) {
          return Promise.resolve(
            new Response(JSON.stringify(run), { status: 200, headers: { "Content-Type": "application/json" } })
          );
        }
        return Promise.resolve(new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } }));
      })
    );

    renderPage(`/runs/${run.id}/review`);

    expect(await screen.findByText("392 open review")).toBeTruthy();
    expect(await screen.findByText("No review pairs found")).toBeTruthy();
    expect(screen.getByText(run.source_file)).toBeTruthy();
    expect(screen.getByText(run.source_sha256)).toBeTruthy();
    expect(screen.queryByText("Open review work remains")).toBeNull();
    expect(screen.queryByText("Source dataset")).toBeNull();
    expect(screen.queryByText("Source rows")).toBeNull();
    const workbenchNavigation = screen.getByLabelText("Review workbench navigation");
    expect(workbenchNavigation.textContent).toContain("Overview");
    expect(workbenchNavigation.className).toContain("hidden");
    expect(workbenchNavigation.className).toContain("md:flex");
    const focusedHeader = workbenchNavigation.parentElement?.parentElement as HTMLElement;
    expect(focusedHeader.className).toContain("hidden");
    expect(focusedHeader.className).toContain("md:flex");
    const routeLinks = screen.getAllByRole("link").map((link) => ({
      href: (link as HTMLAnchorElement).getAttribute("href"),
      text: link.textContent || ""
    }));
    expect(routeLinks.findIndex((link) => link.href === `/runs/${run.id}/review`)).toBeLessThan(
      routeLinks.findIndex((link) => link.href === `/runs/${run.id}/overview`)
    );
  });

  it("frames cluster summary as audit evidence with file actions", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes(`/api/runs/${run.id}/clusters`)) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                columns: ["canonical_id", "record_count", "requires_review"],
                rows: [
                  {
                    canonical_id: "DOE_LOC_0001",
                    record_count: 3,
                    requires_review: "false"
                  }
                ],
                total: 1,
                page: 1,
                page_size: 100
              }),
              { status: 200, headers: { "Content-Type": "application/json" } }
            )
          );
        }
        if (url.includes(`/api/runs/${run.id}`)) {
          return Promise.resolve(
            new Response(JSON.stringify(run), { status: 200, headers: { "Content-Type": "application/json" } })
          );
        }
        return Promise.resolve(new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } }));
      })
    );

    renderPage(`/runs/${run.id}/clusters`);

    expect(await screen.findByText("Cluster audit")).toBeTruthy();
    expect(screen.getByText("Use cluster rows as grouping evidence")).toBeTruthy();
    expect(screen.getByText("Match edges")).toBeTruthy();
    expect(screen.getByText("Auto duplicate edges")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Open cluster folder" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Copy cluster path" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Open artifact folder" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Copy artifact path" })).toBeNull();
    expect(await screen.findByText("DOE_LOC_0001")).toBeTruthy();
  });
});
