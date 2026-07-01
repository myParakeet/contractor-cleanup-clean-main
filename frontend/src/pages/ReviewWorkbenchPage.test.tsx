import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ReviewWorkbenchPage } from "./ReviewWorkbenchPage";

const runId = "20260604_full_sample_current_dataset_dedupe";

const sample = {
  edge_id: "SRC_00000003__SRC_00000004",
  unique_id_l: "SRC_00000003",
  unique_id_r: "SRC_00000004",
  name_l: "Bright HVAC",
  name_r: "Bright HVAC LLC",
  address_l: "10 Main St",
  address_r: "10 Main Street",
  location_l: "Sacramento, CA, 95825",
  location_r: "Sacramento, CA, 95825",
  phone_l: "555-0100",
  phone_r: "+1 555-0100",
  website_l: "example.com",
  website_r: "example.com",
  decision_reason: "same_phone_and_name_similarity",
  match_probability_percent: 93,
  same_street_zip: false,
  same_phone: true,
  same_domain_zip: true,
  same_full_address: false,
  conflicts: []
};

const lane = {
  id: "same_phone_or_domain",
  label: "Shared phone or domain",
  description: "Open pairs at or above 90% match probability with phone or website-domain support.",
  suggested_action: "merge",
  guardrail: "Requires same_phone or same_domain_zip and no conflict flags.",
  total_count: 2,
  open_count: 2,
  decided_count: 0,
  conflict_count: 0,
  probability_min_percent: 93,
  probability_max_percent: 96,
  sample: [sample]
};

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <ReviewWorkbenchPage runId={runId} />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("ReviewWorkbenchPage", () => {
  it("previews and applies a bulk decision through the API", async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith(`/api/runs/${runId}/review-workbench`) && (!init || init.method === undefined)) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              run_id: runId,
              summary: { id: runId },
              review_total: 4,
              review_open: 2,
              review_decided: 2,
              saved_decisions: 2,
              bulk_ready_open: 2,
              lanes: [lane],
              conflict_flags: [
                {
                  column: "hard_conflict",
                  label: "Hard locator conflict",
                  meaning: "State differs, or ZIP differs without same-phone or same-domain support.",
                  operator_action: "Bulk merge is blocked. Pair-by-pair merge requires a reviewer note."
                }
              ],
              reason_counts: [{ value: "same_phone_and_name_similarity", count: 2 }],
              open_reason_counts: [{ value: "same_phone_and_name_similarity", count: 2 }],
              cluster_workload: {
                total_clusters: 3,
                review_clusters: 1,
                multi_record_clusters: 1,
                largest_cluster_size: 3,
                status_counts: [{ value: "needs_review", count: 1 }],
                largest_clusters: [
                  {
                    canonical_id: "DOE_LOC_000001",
                    name: "Bright HVAC",
                    cluster_size: 3,
                    status: "needs_review",
                    requires_review: true
                  }
                ]
              }
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }
      if (url.endsWith(`/api/runs/${runId}/review-workbench/bulk-preview`)) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              run_id: runId,
              lane,
              action: "merge",
              note_required: false,
              reviewer_required: true,
              count: 2,
              expected_count: 2,
              conflict_count: 0,
              note: "",
              sample: [sample]
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }
      if (url.endsWith(`/api/runs/${runId}/review-workbench/bulk-apply`)) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              run_id: runId,
              lane,
              action: "merge",
              applied_count: 2,
              conflict_count: 0,
              path: "C:\\project\\outputs\\review_decisions.csv",
              sample: [sample]
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }
      return Promise.resolve(new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } }));
    });
    vi.stubGlobal("fetch", fetchMock);

    renderPage();

    expect(await screen.findByText("Review workbench")).toBeTruthy();
    expect(screen.getAllByText("Shared phone or domain").length).toBeGreaterThan(0);
    await userEvent.type(screen.getByLabelText(/Reviewer email/i), "analyst@example.gov");
    await userEvent.click(screen.getByRole("button", { name: /Preview selection/i }));

    expect(await screen.findByText("Preview locked")).toBeTruthy();
    expect(screen.getByText("2 open rows match the selected criteria.")).toBeTruthy();
    expect(screen.getByText(/server still finds exactly/i)).toBeTruthy();
    await userEvent.click(screen.getByRole("checkbox"));
    await userEvent.click(screen.getByRole("button", { name: /Apply bulk decision/i }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        `/api/runs/${encodeURIComponent(runId)}/review-workbench/bulk-apply`,
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({
            lane_id: "same_phone_or_domain",
            action: "merge",
            note: "",
            reviewer_email: "analyst@example.gov",
            expected_count: 2
          })
        })
      );
    });
    expect(await screen.findByText("Saved 2 merge decisions to review_decisions.csv.")).toBeTruthy();
  });

  it("shows an actionable unavailable state when workbench artifacts are missing", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve(
          new Response(JSON.stringify({ detail: "Not found" }), {
            status: 404,
            headers: { "Content-Type": "application/json" }
          })
        )
      )
    );

    renderPage();

    expect(await screen.findByText("Review workbench unavailable")).toBeTruthy();
    expect(screen.getByText("Bulk lane controls are only available when the run has review workbench artifacts.")).toBeTruthy();
    expect(screen.getByText("Not found")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Retry/i })).toBeTruthy();
    expect(screen.getByRole("link", { name: /Pair review/i }).getAttribute("href")).toBe(`/runs/${runId}/review`);
  });
});
