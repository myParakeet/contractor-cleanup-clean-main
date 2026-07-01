import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RunsPage } from "./RunsPage";

const smoke = {
  id: "first_smoke_current_dataset_dedupe",
  label: "first_smoke",
  timestamp: "20260603_231310",
  status: "complete",
  source_file: "data/raw/current_dataset/smoke.csv",
  source_filename: "smoke.csv",
  source_sha256: "111111111111abcdef",
  source_encoding: "utf-8",
  source_row_count: 500,
  clean_row_count: 491,
  review_count: 5,
  auto_duplicate_edges: 9,
  match_edge_count: 14,
  auto_merge_percent: 64.3,
  review_percent: 1,
  warnings_count: 7,
  warnings: [],
  review_decisions_count: 0,
  last_modified: "2026-06-03T23:13:10",
  path: "outputs/first_smoke_current_dataset_dedupe"
};

const full = {
  ...smoke,
  id: "20260604_full_sample_current_dataset_dedupe",
  label: "full_sample",
  timestamp: "20260604",
  source_file: "data/raw/current_dataset/full.csv",
  source_filename: "full.csv",
  source_sha256: "222222222222abcdef",
  source_row_count: 4176,
  clean_row_count: 3818,
  review_count: 398,
  auto_duplicate_edges: 406,
  match_edge_count: 825,
  auto_merge_percent: 49.2,
  review_percent: 9.5,
  warnings_count: 6,
  last_modified: "2026-06-04T00:00:00",
  path: "outputs/20260604_full_sample_current_dataset_dedupe"
};

const longAuditRun = {
  ...full,
  id: "20260604_long_source_identity_current_dataset_dedupe",
  label: "long_source_identity",
  source_file:
    "C:\\Users\\operator\\project\\data\\raw\\current_dataset\\2026-2-17 FULL UPLOAD FILE - DOE Energy Skilled Recognized Contractors - Points of Interest.csv",
  source_filename: "2026-2-17 FULL UPLOAD FILE - DOE Energy Skilled Recognized Contractors - Points of Interest.csv",
  source_sha256: "66304b5e3505abcdef66304b5e3505abcdef66304b5e3505abcdef66304b5e3505abcd"
};

const warningOnlyRun = {
  ...smoke,
  id: "warning_only_current_dataset_dedupe",
  label: "warning_only",
  review_count: 0,
  warnings_count: 2,
  decision_counts: {}
};

const handoffReadyRun = {
  ...smoke,
  id: "handoff_ready_current_dataset_dedupe",
  label: "handoff_ready",
  review_count: 5,
  warnings_count: 0,
  decision_counts: { merge: 3, separate: 2 },
  review_decisions_count: 5
};

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <RunsPage />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("RunsPage", () => {
  it("puts the run inventory before comparison controls", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve(new Response(JSON.stringify([full, smoke]), { status: 200, headers: { "Content-Type": "application/json" } }))
      )
    );

    renderPage();

    const inventoryHeading = await screen.findByText("Run inventory");
    const comparisonHeading = screen.getByText("Run comparison");
    expect(Boolean(inventoryHeading.compareDocumentPosition(comparisonHeading) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    expect(await screen.findByText("2 shown")).toBeTruthy();
    expect(screen.getByRole("link", { name: "New run" }).getAttribute("href")).toBe("/run");
    expect(document.querySelectorAll("a button")).toHaveLength(0);
    expect(screen.getAllByText("Next action").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Review open pairs").length).toBeGreaterThan(0);
    expect(screen.getAllByRole("link", { name: "Review 398 open pairs for full_sample" }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole("link", { name: "Open dossier for full_sample" }).length).toBeGreaterThan(0);

    await userEvent.type(screen.getByPlaceholderText("Filter runs"), "full.csv");

    expect(await screen.findByText("1 shown")).toBeTruthy();
  });

  it("filters runs by source filename as well as run labels", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve(new Response(JSON.stringify([full, smoke]), { status: 200, headers: { "Content-Type": "application/json" } }))
      )
    );

    renderPage();

    await userEvent.type(await screen.findByPlaceholderText("Filter runs"), "full.csv");

    expect(screen.getAllByText("full_sample").length).toBeGreaterThan(0);
    expect(screen.queryByText(smoke.id)).toBeNull();
  });

  it("warns and shows normalized rates when comparing different sample sizes", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("/api/runs/compare")) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                left: smoke,
                right: full,
                deltas: {
                  source_row_count: 3676,
                  review_count: 393,
                  auto_merge_percent: -15.099999999999994
                },
                decision_deltas: {
                  high_probability_with_risky_locator: 12
                }
              }),
              { status: 200, headers: { "Content-Type": "application/json" } }
            )
          );
        }
        return Promise.resolve(
          new Response(JSON.stringify([full, smoke]), { status: 200, headers: { "Content-Type": "application/json" } })
        );
      })
    );

    renderPage();
    expect((await screen.findAllByText("full_sample")).length).toBeGreaterThan(0);
    await userEvent.selectOptions(screen.getByLabelText("Compare from"), smoke.id);
    await userEvent.selectOptions(screen.getByLabelText("Compare to"), full.id);

    expect(await screen.findByText(/different row counts/i)).toBeTruthy();
    expect(screen.getByText(/different source files or checksums/i)).toBeTruthy();
    expect(screen.getByText("Review pairs per 1k rows")).toBeTruthy();
    expect(screen.getByText("Auto edges per 1k rows")).toBeTruthy();
    expect(screen.getByText("Normalized workload")).toBeTruthy();
    expect(screen.getByText("Largest returned deltas")).toBeTruthy();
    expect(screen.getByText("Open review change")).toBeTruthy();
    expect(screen.getAllByText("full.csv").length).toBeGreaterThan(0);
    expect(screen.getAllByRole("link", { name: "Review 398 open pairs for full_sample" }).length).toBeGreaterThan(0);
    expect(screen.getByText("-15.1 pp")).toBeTruthy();
    expect(screen.getByText("Decision mix changed")).toBeTruthy();
    expect(screen.getByText("+12")).toBeTruthy();
  });

  it("labels each run with a single next action before secondary workflow links", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve(
          new Response(JSON.stringify([handoffReadyRun, warningOnlyRun, full]), {
            status: 200,
            headers: { "Content-Type": "application/json" }
          })
        )
      )
    );

    renderPage();

    expect(await screen.findByText("3 shown")).toBeTruthy();
    expect(screen.getAllByText("Review open pairs").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Inspect warnings").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Ready for handoff").length).toBeGreaterThan(0);
    expect(screen.getAllByRole("link", { name: "Review 398 open pairs for full_sample" }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole("link", { name: "Open dossier for warning_only" }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole("link", { name: "Open dossier for handoff_ready" }).length).toBeGreaterThan(0);
    expect(screen.getAllByText("Workflow").length).toBeGreaterThan(0);
  });

  it("shows full source path and checksum in run history identity cells", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve(
          new Response(JSON.stringify([longAuditRun]), { status: 200, headers: { "Content-Type": "application/json" } })
        )
      )
    );

    renderPage();

    expect((await screen.findAllByText(longAuditRun.source_filename)).length).toBeGreaterThan(0);
    expect(screen.getAllByText(longAuditRun.source_file).length).toBeGreaterThan(0);
    expect(screen.getAllByText(longAuditRun.source_sha256).length).toBeGreaterThan(0);
  });

  it("shows selected comparison input identity before both runs are chosen", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve(
          new Response(JSON.stringify([longAuditRun, smoke]), { status: 200, headers: { "Content-Type": "application/json" } })
        )
      )
    );

    renderPage();

    expect((await screen.findAllByText("long_source_identity")).length).toBeGreaterThan(0);
    await userEvent.selectOptions(screen.getByLabelText("Compare from"), longAuditRun.id);

    expect(await screen.findByText("Selected comparison inputs")).toBeTruthy();
    expect(screen.getByText("From selection")).toBeTruthy();
    expect(screen.getByText("Choose a run to compare against")).toBeTruthy();
    expect(screen.getAllByText(longAuditRun.source_filename).length).toBeGreaterThan(0);
    expect(screen.getAllByText(longAuditRun.source_file).length).toBeGreaterThan(0);
    expect(screen.getAllByText(longAuditRun.source_sha256).length).toBeGreaterThan(0);
  });

  it("keeps controls visible and offers reset when filters match no runs", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve(new Response(JSON.stringify([full, smoke]), { status: 200, headers: { "Content-Type": "application/json" } }))
      )
    );

    renderPage();

    await userEvent.type(await screen.findByPlaceholderText("Filter runs"), "no-such-run");

    expect(await screen.findByText("No runs match the filters")).toBeTruthy();
    expect(screen.getByPlaceholderText("Filter runs")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Reset filters" }));

    expect((await screen.findAllByText("full_sample")).length).toBeGreaterThan(0);
    expect((screen.getByPlaceholderText("Filter runs") as HTMLInputElement).value).toBe("");
  });

  it("shows run-history API errors instead of an empty-history state", async () => {
    const fetchMock = vi.fn(() =>
      Promise.resolve(
        new Response(JSON.stringify({ detail: "outputs folder could not be read" }), {
          status: 500,
          headers: { "Content-Type": "application/json" }
        })
      )
    );
    vi.stubGlobal("fetch", fetchMock);

    renderPage();

    expect(await screen.findByText("Could not load run history.")).toBeTruthy();
    expect(screen.getByText("outputs folder could not be read")).toBeTruthy();
    expect(screen.queryByText("No run folders yet")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
