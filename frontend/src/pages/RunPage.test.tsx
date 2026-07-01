import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useUiStore } from "../state/uiStore";
import { RunPage } from "./RunPage";

const primarySource = "C:\\Users\\operator\\project\\data\\raw\\current_dataset\\current.csv";
const alternateSource = "C:\\Users\\operator\\project\\data\\raw\\current_dataset\\new_upload.csv";

function renderPage(initialEntries = ["/run"]) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={initialEntries}>
        <RunPage />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, "scrollTo", {
    configurable: true,
    value: vi.fn()
  });
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
    configurable: true,
    value: vi.fn()
  });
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

describe("RunPage", () => {
  it("lets an operator choose a raw dataset and starts the CLI with that file", async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      void init;
      const url = String(input);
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
                    required_columns: ["Name"],
                    expected_column_count: 1,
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
                    message: "Required DOE contractor columns are present; 1 extra columns will be preserved.",
                    required_columns: ["Name"],
                    expected_column_count: 1,
                    missing_required_columns: [],
                    extra_columns: ["Operator Notes"]
                  },
                  error: null
                }
              ],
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
      if (url === "/api/runs") {
        return Promise.resolve(
          new Response(JSON.stringify({ run_id: "run_1", ws_url: "/api/runs/run_1/log", command: "queued" }), {
            status: 200,
            headers: { "Content-Type": "application/json" }
          })
        );
      }
      return Promise.resolve(new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } }));
    });
    vi.stubGlobal("fetch", fetchMock);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: vi.fn().mockResolvedValue(undefined) }
    });
    function MockWebSocket(this: { close: () => void }) {
      this.close = vi.fn();
    }
    vi.stubGlobal("WebSocket", MockWebSocket);

    renderPage();

    expect((await screen.findAllByText(/10 rows/)).length).toBeGreaterThan(0);
    const select = screen.getByLabelText("Source dataset");
    expect(screen.getByText("Open source folder")).toBeTruthy();
    expect(screen.getByText("Refresh list")).toBeTruthy();

    await userEvent.selectOptions(select, alternateSource);

    expect((await screen.findAllByText(/25 rows/)).length).toBeGreaterThan(0);
    expect(screen.getByText("Selected source fingerprint")).toBeTruthy();
    expect(screen.getAllByText(alternateSource).length).toBeGreaterThan(0);
    expect(screen.getByText("SHA256 222222222222abcdef")).toBeTruthy();
    expect(screen.getByText(/Extra columns preserved: Operator Notes/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Use Full selected CSV scope" }).getAttribute("aria-pressed")).toBe("true");
    const smokeScope = screen.getByRole("button", { name: "Use Smoke check scope" });
    await userEvent.click(smokeScope);
    expect(smokeScope.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByText("This run will process the first 500 rows of the selected CSV.")).toBeTruthy();
    expect(screen.getByText((text) => text.includes("--limit-rows 500"))).toBeTruthy();
    expect(screen.getByText((text) => text.includes(`--input "${alternateSource}"`))).toBeTruthy();
    expect(screen.getByText("Output contract")).toBeTruthy();
    expect(screen.getByText("validation_report.md")).toBeTruthy();
    expect(screen.getByText("clean_contractors.csv")).toBeTruthy();
    expect(screen.getByText("review_queue.csv")).toBeTruthy();
    expect(screen.getByText("cluster_summary.csv")).toBeTruthy();
    expect(screen.getByText(/Publication handoff remains gated/i)).toBeTruthy();

    await userEvent.click(screen.getByRole("button", { name: "Copy command" }));
    await waitFor(() => {
      expect(navigator.clipboard.writeText).toHaveBeenCalledWith(expect.stringContaining(`--input "${alternateSource}"`));
    });
    expect(await screen.findByText("Command copied to clipboard.")).toBeTruthy();

    await userEvent.click(screen.getByRole("button", { name: "Start run" }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith("/api/runs", expect.objectContaining({ method: "POST" }));
    });
    const runCall = fetchMock.mock.calls.find(([url]) => String(url) === "/api/runs");
    const payload = JSON.parse(String((runCall?.[1] as RequestInit).body));
    expect(payload.source_path).toBe(alternateSource);
  });

  it("asks before launching the full selected CSV when the source is large", async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      void init;
      const url = String(input);
      if (url === "/api/source") {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              path: primarySource,
              directory: "C:\\Users\\operator\\project\\data\\raw\\current_dataset",
              exists: true,
              candidates: [primarySource],
              candidate_details: [
                {
                  path: primarySource,
                  exists: true,
                  sha256: "111111111111abcdef",
                  encoding: "utf-8",
                  row_count: 4176,
                  column_count: 19,
                  last_modified: "2026-06-04T00:00:00",
                  format: {
                    valid: true,
                    status: "valid",
                    message: "Matches expected DOE contractor CSV format.",
                    required_columns: ["Name"],
                    expected_column_count: 1,
                    missing_required_columns: [],
                    extra_columns: []
                  },
                  error: null
                }
              ],
              sha256: "111111111111abcdef",
              encoding: "utf-8",
              row_count: 4176,
              column_count: 19,
              last_modified: "2026-06-04T00:00:00",
              format: {
                valid: true,
                status: "valid",
                message: "Matches expected DOE contractor CSV format.",
                required_columns: ["Name"],
                expected_column_count: 1,
                missing_required_columns: [],
                extra_columns: []
              },
              error: null
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }
      if (url === "/api/runs") {
        return Promise.resolve(
          new Response(JSON.stringify({ run_id: "run_1", ws_url: "/api/runs/run_1/log", command: "queued" }), {
            status: 200,
            headers: { "Content-Type": "application/json" }
          })
        );
      }
      return Promise.resolve(new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } }));
    });
    vi.stubGlobal("fetch", fetchMock);
    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
    function MockWebSocket(this: { close: () => void }) {
      this.close = vi.fn();
    }
    vi.stubGlobal("WebSocket", MockWebSocket);

    renderPage();

    expect(await screen.findByText(/Full selected CSV: 4,176 rows/)).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Start run" }));
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining("4,176 rows"));
    expect(fetchMock.mock.calls.some(([url]) => String(url) === "/api/runs")).toBe(false);

    await userEvent.click(screen.getByRole("button", { name: "Start run" }));

    await waitFor(() => {
      expect(fetchMock.mock.calls.some(([url]) => String(url) === "/api/runs")).toBe(true);
    });
  });

  it("replaces a stale stored source path with a discovered raw CSV", async () => {
    const staleSource = "C:\\Users\\operator\\Downloads\\old.csv";
    useUiStore.setState({
      runDraft: {
        label: "",
        sourcePath: staleSource,
        limitRows: "",
        encoding: ""
      }
    });
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        const url = String(input);
        if (url === "/api/source") {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                path: primarySource,
                directory: "C:\\Users\\operator\\project\\data\\raw\\current_dataset",
                exists: true,
                candidates: [primarySource],
                candidate_details: [
                  {
                    path: primarySource,
                    exists: true,
                    sha256: "111111111111abcdef",
                    encoding: "utf-8",
                    row_count: 10,
                    column_count: 3,
                    last_modified: "2026-06-04T00:00:00",
                    error: null
                  }
                ],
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

    expect((await screen.findAllByText(/10 rows/)).length).toBeGreaterThan(0);
    expect(screen.getByText((text) => text.includes(`--input "${primarySource}"`))).toBeTruthy();
    expect(screen.queryByText((text) => text.includes(staleSource))).toBeNull();
  });

  it("hydrates run-page query parameters once so operator edits are not overwritten", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        const url = String(input);
        if (url === "/api/source") {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                path: primarySource,
                directory: "C:\\Users\\operator\\project\\data\\raw\\current_dataset",
                exists: true,
                candidates: [primarySource],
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
                      required_columns: ["Name"],
                      expected_column_count: 1,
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
                  required_columns: ["Name"],
                  expected_column_count: 1,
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

    renderPage(["/run?label=settings_smoke&limit_rows=500"]);

    const labelInput = (await screen.findByDisplayValue("settings_smoke")) as HTMLInputElement;
    await userEvent.type(labelInput, "_custom");

    expect(labelInput.value).toBe("settings_smoke_custom");
    expect(screen.queryByDisplayValue("settings_smoke")).toBeNull();
  });

  it("explains why a malformed source cannot be run", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        const url = String(input);
        if (url === "/api/source") {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                path: primarySource,
                directory: "C:\\Users\\operator\\project\\data\\raw\\current_dataset",
                exists: true,
                candidates: [primarySource],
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
                      valid: false,
                      status: "invalid",
                      message: "Missing 2 required DOE contractor columns.",
                      required_columns: [],
                      expected_column_count: 19,
                      missing_required_columns: ["Name", "Phone"],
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
                  valid: false,
                  status: "invalid",
                  message: "Missing 2 required DOE contractor columns.",
                  required_columns: [],
                  expected_column_count: 19,
                  missing_required_columns: ["Name", "Phone"],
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

    await waitFor(() => {
      expect(screen.getAllByText("Missing 2 required DOE contractor columns.").length).toBeGreaterThan(0);
    });
    const start = screen.getByRole("button", { name: "Start run" });
    expect((start as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/Missing: Name, Phone/)).toBeTruthy();
  });

  it("shows a checking state before a recovered run status is known", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        const url = String(input);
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
        if (url === "/api/runs/recovered_current_dataset_dedupe") {
          return new Promise<Response>(() => undefined);
        }
        return Promise.resolve(new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } }));
      })
    );
    function MockWebSocket(this: { close: () => void }) {
      this.close = vi.fn();
    }
    vi.stubGlobal("WebSocket", MockWebSocket);

    renderPage(["/run?run_id=recovered_current_dataset_dedupe"]);

    expect(await screen.findByText("Checking run status")).toBeTruthy();
    expect(screen.getByText("Checking generated run status...")).toBeTruthy();
    expect(screen.getByText("Run monitor")).toBeTruthy();
    expect(screen.getByLabelText("Workflow progress")).toBeTruthy();
    expect(screen.getAllByText("Normalizing")).toHaveLength(1);
    expect(screen.getByText("Status telemetry")).toBeTruthy();
    expect(screen.getByText("Current step")).toBeTruthy();
    expect(screen.getByText("Waiting for log")).toBeTruthy();
    expect(screen.getByText("Command unavailable for this run session.")).toBeTruthy();
  });

  it("turns a completed run into an ordered output handoff", async () => {
    const sockets: { onmessage?: (event: { data: string }) => void; close: () => void }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        const url = String(input);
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
        if (url === "/api/runs/done_current_dataset_dedupe") {
          return new Promise<Response>(() => undefined);
        }
        return Promise.resolve(new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } }));
      })
    );
    function MockWebSocket(this: { onmessage?: (event: { data: string }) => void; close: () => void }) {
      this.close = vi.fn();
      sockets.push(this);
    }
    vi.stubGlobal("WebSocket", MockWebSocket);

    renderPage(["/run?run_id=done_current_dataset_dedupe"]);
    await waitFor(() => expect(sockets.length).toBe(1));

    await act(async () => {
      sockets[0].onmessage?.({
        data: JSON.stringify({
          type: "complete",
          status: "completed",
          summary: {
            id: "done_current_dataset_dedupe",
            path: "C:\\project\\outputs\\done_current_dataset_dedupe",
            timestamp: "done",
            label: "done",
            status: "complete",
            source_row_count: 4176,
            clean_row_count: 3890,
            review_count: 6,
            auto_duplicate_edges: 120,
            match_edge_count: 180,
            auto_merge_percent: 91.2,
            review_percent: 1.4,
            warnings_count: 2,
            warnings: ["Check unmatched source rows"],
            review_decisions_count: 3,
            last_modified: "2026-06-04T00:00:00",
            validation_report: "C:\\project\\outputs\\done_current_dataset_dedupe\\validation_report.md",
            decision_counts: { merge: 1, separate: 2 }
          }
        })
      });
    });

    expect(await screen.findByText("Completion handoff")).toBeTruthy();
    expect(screen.getByText("1. Validation report first")).toBeTruthy();
    expect(screen.getByText("2. Human review gate")).toBeTruthy();
    expect(screen.getByText("3. Output folder")).toBeTruthy();
    expect(screen.getByText("Resolve 3 open records before final publication.")).toBeTruthy();
    expect(screen.getByText("Publication gate")).toBeTruthy();
    expect(screen.getByText(/Generated artifacts are ready for inspection/i)).toBeTruthy();
    expect(screen.getByText("Open run overview").closest("a")?.getAttribute("href")).toBe("/runs/done_current_dataset_dedupe/overview");
    expect(screen.getByText("Open review queue").closest("a")?.getAttribute("href")).toBe("/runs/done_current_dataset_dedupe/review");
    expect(screen.getAllByRole("button", { name: "Open output folder" })).toHaveLength(1);
    expect(screen.queryByText("View results")).toBeNull();
  });

  it("renders an early failed WebSocket summary without KPI assumptions", async () => {
    const sockets: { onmessage?: (event: { data: string }) => void; close: () => void }[] = [];
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
        const url = String(input);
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
        if (url === "/api/runs/early_fail_current_dataset_dedupe") {
          return new Promise<Response>(() => undefined);
        }
        if (url === "/api/runs") {
          return Promise.resolve(new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } }));
        }
        if (url === "/api/reveal") {
          return Promise.resolve(new Response(JSON.stringify({ path: "C:\\project\\outputs\\.ui_run_status\\early_fail_current_dataset_dedupe.process.log", revealed: "C:\\project\\outputs\\.ui_run_status" }), { status: 200, headers: { "Content-Type": "application/json" } }));
        }
        return Promise.resolve(new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } }));
      });
    vi.stubGlobal("fetch", fetchMock);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: vi.fn().mockResolvedValue(undefined) }
    });
    function MockWebSocket(this: { onmessage?: (event: { data: string }) => void; close: () => void }) {
      this.close = vi.fn();
      sockets.push(this);
    }
    vi.stubGlobal("WebSocket", MockWebSocket);

    renderPage(["/run?run_id=early_fail_current_dataset_dedupe"]);
    await waitFor(() => expect(sockets.length).toBe(1));

    await act(async () => {
      sockets[0].onmessage?.({
        data: JSON.stringify({
          type: "complete",
          status: "failed",
          summary: {
            id: "early_fail_current_dataset_dedupe",
            path: "C:\\project\\outputs\\early_fail_current_dataset_dedupe",
            status: "failed",
            error: "Run folder was not created.",
            ui_status: {
              process_log: "C:\\project\\outputs\\.ui_run_status\\early_fail_current_dataset_dedupe.process.log",
              process_log_tail: "Traceback: fixture failure"
            }
          }
        })
      });
    });

    expect((await screen.findAllByText("Run failed")).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("Run folder was not created.")).toBeTruthy();
    expect(screen.getByText(/early_fail_current_dataset_dedupe\.process\.log/)).toBeTruthy();
    expect(screen.getByText("Traceback: fixture failure")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Open failure log folder" }));
    await userEvent.click(screen.getByRole("button", { name: "Copy error summary" }));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith("/api/reveal", expect.objectContaining({ method: "POST" }));
      expect(navigator.clipboard.writeText).toHaveBeenCalledWith(expect.stringContaining("Run folder was not created."));
    });
    expect(await screen.findByText("Error summary copied to clipboard.")).toBeTruthy();
    expect(screen.queryByText("Source rows")).toBeNull();
  });

  it("shows feedback when a run cannot be cancelled by this UI session", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        const url = String(input);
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
        if (url === "/api/runs/cancel_me_current_dataset_dedupe") {
          return new Promise<Response>(() => undefined);
        }
        if (url === "/api/runs/cancel_me_current_dataset_dedupe/cancel") {
          return Promise.resolve(
            new Response(JSON.stringify({ cancelled: false }), { status: 200, headers: { "Content-Type": "application/json" } })
          );
        }
        return Promise.resolve(new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } }));
      })
    );
    function MockWebSocket(this: { close: () => void }) {
      this.close = vi.fn();
    }
    vi.stubGlobal("WebSocket", MockWebSocket);

    renderPage(["/run?run_id=cancel_me_current_dataset_dedupe"]);

    await userEvent.click(await screen.findByRole("button", { name: "Cancel run" }));

    expect(await screen.findByText(/cannot cancel that process/i)).toBeTruthy();
  });

  it("lets an operator jump to warnings in the live log", async () => {
    const sockets: { onmessage?: (event: { data: string }) => void; close: () => void }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        const url = String(input);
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
        if (url === "/api/runs/warn_current_dataset_dedupe") {
          return new Promise<Response>(() => undefined);
        }
        return Promise.resolve(new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } }));
      })
    );
    function MockWebSocket(this: { onmessage?: (event: { data: string }) => void; close: () => void }) {
      this.close = vi.fn();
      sockets.push(this);
    }
    vi.stubGlobal("WebSocket", MockWebSocket);

    renderPage(["/run?run_id=warn_current_dataset_dedupe"]);
    await waitFor(() => expect(sockets.length).toBe(1));

    await act(async () => {
      sockets[0].onmessage?.({ data: JSON.stringify({ type: "line", line: "INFO Normalizing source rows" }) });
      sockets[0].onmessage?.({ data: JSON.stringify({ type: "line", line: "WARNING check this pair count" }) });
    });

    expect(screen.getByText("Run monitor")).toBeTruthy();
    expect(screen.getByLabelText("Workflow progress")).toBeTruthy();
    expect(screen.getAllByText("Splink matching")).toHaveLength(1);
    expect(screen.getByText("Current log marker")).toBeTruthy();
    expect(screen.getByText("Log lines")).toBeTruthy();
    expect(screen.getAllByText("2").length).toBeGreaterThan(0);
    expect(screen.getByText("Warnings/errors")).toBeTruthy();
    expect(screen.getAllByText("1").length).toBeGreaterThan(0);
    await userEvent.click(await screen.findByRole("button", { name: "Jump to warning (1)" }));

    expect(vi.mocked(HTMLElement.prototype.scrollIntoView)).toHaveBeenCalled();
    expect((screen.getByLabelText("Auto-scroll") as HTMLInputElement).checked).toBe(false);
  });
});
