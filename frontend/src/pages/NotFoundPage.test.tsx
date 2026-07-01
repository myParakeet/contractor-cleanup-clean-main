import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NotFoundPage } from "./NotFoundPage";

const latestRun = {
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
  warnings_count: 0,
  warnings: [],
  review_decisions_count: 392,
  decision_counts: { merge: 4, separate: 2 },
  last_modified: "2026-06-04T00:00:00",
  path: "outputs/20260604_full_sample_current_dataset_dedupe"
};

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="current-path">{location.pathname}</div>;
}

function renderPage(initialPath = "/stale/review-workbench?run=old#top") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[initialPath]}>
        <Routes>
          <Route
            path="*"
            element={
              <>
                <NotFoundPage />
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

describe("NotFoundPage", () => {
  it("keeps the stale address visible and offers workflow recovery links", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve(new Response(JSON.stringify([latestRun]), { status: 200, headers: { "Content-Type": "application/json" } }))
      )
    );

    renderPage();

    expect(await screen.findByText("Route not found")).toBeTruthy();
    expect(screen.getByText("/stale/review-workbench?run=old#top")).toBeTruthy();
    expect(screen.getByTestId("current-path").textContent).toBe("/stale/review-workbench");
    expect(screen.getByRole("link", { name: /Dashboard/i }).getAttribute("href")).toBe("/");
    expect(screen.getByRole("link", { name: /Configure inputs/i }).getAttribute("href")).toBe("/configure");
    expect(screen.getByRole("link", { name: /Launch run/i }).getAttribute("href")).toBe("/run");
    expect(screen.getByRole("link", { name: /Output history/i }).getAttribute("href")).toBe("/runs");
    expect((await screen.findByRole("link", { name: "Open latest output" })).getAttribute("href")).toBe(
      `/runs/${latestRun.id}/overview`
    );
    expect(screen.getByRole("link", { name: "Open workbench" }).getAttribute("href")).toBe(`/runs/${latestRun.id}/workbench`);
  });

  it("falls back to launch when there are no run folders", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } })))
    );

    renderPage("/dead/link");

    expect(await screen.findByText("No generated run folders were returned by the API.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Start a run" }).getAttribute("href")).toBe("/run");
  });
});
