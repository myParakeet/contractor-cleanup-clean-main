import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useUiStore } from "../state/uiStore";
import { HomePage } from "./HomePage";

const primarySource = "C:\\Users\\operator\\project\\data\\raw\\current_dataset\\current.csv";
const alternateSource = "C:\\Users\\operator\\project\\data\\raw\\current_dataset\\new_upload.csv";

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="source-path">{new URLSearchParams(location.search).get("source_path")}</div>;
}

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/"]}>
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/run" element={<LocationProbe />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

beforeEach(() => {
  useUiStore.setState({
    runDraft: {
      label: "",
      sourcePath: "",
      limitRows: "",
      encoding: ""
    }
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("HomePage", () => {
  it("distinguishes a malformed first-run CSV from a missing source", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        const url = String(input);
        if (url === "/api/runs") {
          return Promise.resolve(new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } }));
        }
        if (url === "/api/source") {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                path: primarySource,
                directory: "C:\\Users\\operator\\project\\data\\raw\\current_dataset",
                exists: true,
                candidates: [primarySource],
                candidate_details: [],
                sha256: "111111111111abcdef",
                encoding: "utf-8",
                row_count: 10,
                column_count: 3,
                last_modified: "2026-06-04T00:00:00",
                format: {
                  valid: false,
                  status: "invalid",
                  message: "Missing required DOE contractor columns.",
                  required_columns: ["Name"],
                  expected_column_count: 19,
                  missing_required_columns: ["Name"],
                  extra_columns: []
                },
                error: null
              }),
              { status: 200, headers: { "Content-Type": "application/json" } }
            )
          );
        }
        return Promise.resolve(new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } }));
      })
    );

    renderPage();

    expect((await screen.findAllByText("Format issue")).length).toBeGreaterThan(0);
    expect(screen.getByText(/does not match the expected contractor format/i)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Run 500-row smoke test" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("carries a selected first-run source into the smoke-test run", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        const url = String(input);
        if (url === "/api/runs") {
          return Promise.resolve(new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } }));
        }
        if (url === "/api/source") {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                path: primarySource,
                directory: "C:\\Users\\operator\\project\\data\\raw\\current_dataset",
                exists: true,
                candidates: [primarySource, alternateSource],
                candidate_details: [
                  {
                    path: primarySource,
                    exists: true,
                    sha256: "111111111111abcdef",
                    encoding: "utf-8",
                    row_count: 10,
                    column_count: 3,
                    last_modified: "2026-06-04T00:00:00",
                    format: {
                      valid: true,
                      status: "valid",
                      message: "Matches expected DOE contractor CSV format.",
                      required_columns: [],
                      expected_column_count: 19,
                      missing_required_columns: [],
                      extra_columns: []
                    },
                    error: null
                  },
                  {
                    path: alternateSource,
                    exists: true,
                    sha256: "222222222222abcdef",
                    encoding: "utf-8",
                    row_count: 25,
                    column_count: 3,
                    last_modified: "2026-06-04T01:00:00",
                    format: {
                      valid: true,
                      status: "valid",
                      message: "Matches expected DOE contractor CSV format.",
                      required_columns: [],
                      expected_column_count: 19,
                      missing_required_columns: [],
                      extra_columns: []
                    },
                    error: null
                  }
                ],
                sha256: "111111111111abcdef",
                encoding: "utf-8",
                row_count: 10,
                column_count: 3,
                last_modified: "2026-06-04T00:00:00",
                format: {
                  valid: true,
                  status: "valid",
                  message: "Matches expected DOE contractor CSV format.",
                  required_columns: [],
                  expected_column_count: 19,
                  missing_required_columns: [],
                  extra_columns: []
                },
                error: null
              }),
              { status: 200, headers: { "Content-Type": "application/json" } }
            )
          );
        }
        return Promise.resolve(new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } }));
      })
    );

    renderPage();

    expect(await screen.findByText(/10 rows/)).toBeTruthy();
    expect(screen.getAllByText("Format OK").length).toBeGreaterThan(0);
    await userEvent.selectOptions(screen.getByLabelText("First-run source dataset"), alternateSource);
    expect(await screen.findByText(/25 rows/)).toBeTruthy();
    expect(screen.getByText("Selected source fingerprint")).toBeTruthy();
    expect(screen.getByText(alternateSource)).toBeTruthy();
    expect(screen.getAllByText("SHA256 222222222222abcdef").length).toBeGreaterThan(0);

    await userEvent.click(screen.getByRole("button", { name: "Run 500-row smoke test" }));

    await waitFor(() => expect(screen.getByTestId("source-path").textContent).toBe(alternateSource));
    expect(useUiStore.getState().runDraft.sourcePath).toBe(alternateSource);
  });

  it("shows open review progress on the dashboard", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        const url = String(input);
        if (url === "/api/runs") {
          return Promise.resolve(
            new Response(
              JSON.stringify([
                {
                  id: "latest_current_dataset_dedupe",
                  label: "latest",
                  timestamp: "20260604",
                  status: "complete",
                  source_file: "data/raw/current_dataset/full.csv",
                  source_filename: "full.csv",
                  source_sha256: "333333333333abcdef",
                  source_row_count: 100,
                  clean_row_count: 95,
                  review_count: 10,
                  auto_duplicate_edges: 5,
                  match_edge_count: 15,
                  auto_merge_percent: 50,
                  review_percent: 10,
                  warnings_count: 0,
                  warnings: [],
                  review_decisions_count: 5,
                  decision_counts: { merge: 3, separate: 2, defer: 1 },
                  last_modified: "2026-06-04T00:00:00",
                  path: "outputs/latest_current_dataset_dedupe",
                  files: {
                    "clean_contractors.csv": 95,
                    "review_queue.csv": 10,
                    "validation_report.md": 1
                  }
                }
              ]),
              { status: 200, headers: { "Content-Type": "application/json" } }
            )
          );
        }
        if (url === "/api/source") {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                path: primarySource,
                directory: "C:\\Users\\operator\\project\\data\\raw\\current_dataset",
                exists: true,
                candidates: [primarySource],
                candidate_details: [],
                sha256: "111111111111abcdef",
                encoding: "utf-8",
                row_count: 10,
                column_count: 3,
                last_modified: "2026-06-04T00:00:00",
                error: null
              }),
              { status: 200, headers: { "Content-Type": "application/json" } }
            )
          );
        }
        return Promise.resolve(new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } }));
      })
    );

    renderPage();

    expect(await screen.findByText("Open review")).toBeTruthy();
    expect(screen.getAllByText("5").length).toBeGreaterThan(0);
    expect(screen.getByText("5 resolved")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Review open pairs (5)" })).toBeNull();
    expect(screen.getByRole("group", { name: "Review progress: 5 resolved, 1 parked, 4 open" })).toBeTruthy();
    expect(screen.getByText("outputs/latest_current_dataset_dedupe")).toBeTruthy();
    const workflowProgress = screen.getByLabelText("Workflow progress");
    expect(workflowProgress).toBeTruthy();
    expect(within(workflowProgress).queryByRole("link")).toBeNull();
    const latestActions = screen.getByRole("region", { name: "Latest run actions" });
    expect(latestActions).toBeTruthy();
    expect(Boolean(latestActions.compareDocumentPosition(screen.getByText("Open review work is the next gate")) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    expect(screen.getByRole("link", { name: /Inspect generated outputs/i })).toBeTruthy();
    expect(screen.getByRole("link", { name: /Resolve review queue/i })).toBeTruthy();
    expect(screen.getByRole("link", { name: /Adjust parameters/i }).getAttribute("href")).toBe("/configure");
    expect(screen.getByText("Source fingerprint")).toBeTruthy();
    expect(screen.getByText("SHA256 333333333333abcdef")).toBeTruthy();
    expect(screen.getByText("3 files")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Open report" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Copy report path" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Open latest run folder" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Copy latest run path" })).toBeTruthy();
  });
});
