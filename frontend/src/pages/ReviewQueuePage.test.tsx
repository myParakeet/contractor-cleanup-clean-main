import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ReviewQueuePage } from "./ReviewQueuePage";

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <ReviewQueuePage runId="run_1" />
    </QueryClientProvider>
  );
  return client;
}

beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, "scrollTo", {
    configurable: true,
    value: vi.fn()
  });
  Object.defineProperty(HTMLElement.prototype, "getBoundingClientRect", {
    configurable: true,
    value: () => ({
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      right: 400,
      bottom: 720,
      width: 400,
      height: 720,
      toJSON: () => ({})
    })
  });
  class ResizeObserverMock {
    callback: ResizeObserverCallback;

    constructor(callback: ResizeObserverCallback) {
      this.callback = callback;
    }

    observe(target: Element) {
      this.callback(
        [
          {
            target,
            contentRect: target.getBoundingClientRect()
          } as ResizeObserverEntry
        ],
        this as unknown as ResizeObserver
      );
    }
    unobserve() {}
    disconnect() {}
  }
  vi.stubGlobal("ResizeObserver", ResizeObserverMock);
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  document.body.style.pointerEvents = "";
  vi.restoreAllMocks();
});

describe("ReviewQueuePage", () => {
  it("compacts website URLs in the pair comparison without losing the source value", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("/api/runs/run_1/review-queue")) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                total: 1,
                page: 1,
                page_size: 5000,
                columns: ["edge_id", "unique_id_l", "unique_id_r", "decision_reason"],
                rows: [
                  {
                    edge_id: "SRC_1__SRC_2",
                    unique_id_l: "SRC_1",
                    unique_id_r: "SRC_2",
                    decision_reason: "middle_or_high_splink_probability",
                    match_probability: "1.0",
                    hard_conflict: "true",
                    Name_l: "Example Home Performance INC.",
                    Name_r: "Example Home Performance, Inc",
                    Website_l: "https://www.example-home.test/",
                    Website_r: "https://www.example-home.test/medford?utm_source=google&utm_medium=organic&utm_campaign=gmb"
                  }
                ],
                decisions: {}
              }),
              { status: 200, headers: { "Content-Type": "application/json" } }
            )
          );
        }
        return Promise.resolve(new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } }));
      })
    );

    renderPage();

    const comparison = await screen.findByLabelText("Pair comparison");
    expect(comparison.textContent).toContain("example-home.test/medford");
    expect(comparison.textContent).not.toContain("utm_source");
    expect(comparison.textContent).not.toContain("https://");
    expect(
      Array.from(comparison.querySelectorAll("[title]")).some((element) =>
        element.getAttribute("title")?.includes("utm_source=google")
      )
    ).toBe(true);
  });

  it("keeps review rows focused on single-pair decisions and guards overwrites", async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      void init;
      const url = String(input);
      if (url.includes("/api/runs/run_1/review-queue")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              total: 1,
              page: 1,
              page_size: 5000,
              columns: ["edge_id", "unique_id_l", "unique_id_r", "decision_reason", "hard_conflict"],
              rows: [
                {
                  edge_id: "SRC_1__SRC_2",
                  unique_id_l: "SRC_1",
                  unique_id_r: "SRC_2",
                  decision_reason: "high_name_similarity_with_locator_conflict",
                  match_probability: "1.0",
                  hard_conflict: "true",
                  Name_l: "Acme Heating",
                  Name_r: "Acme Heating LLC",
                  review_decision: {
                    unique_id_l: "SRC_1",
                    unique_id_r: "SRC_2",
                    decision_reason: "high_name_similarity_with_locator_conflict",
                    reviewer_action: "separate",
                    reviewer_note: "Called contractor and confirmed separate locations",
                    reviewer_email: "reviewer@example.com",
                    decided_at_iso: "2026-06-04T00:00:00Z"
                  }
                }
              ],
              decisions: {}
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }
      return Promise.resolve(new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } }));
    });
    vi.stubGlobal("fetch", fetchMock);
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    localStorage.setItem("contractor-cleanup-reviewer", "reviewer@example.com");

    renderPage();

    const progress = await screen.findByLabelText(/Review progress/i);
    expect(progress.getAttribute("aria-label")).toContain("1 resolved");
    expect(progress.getAttribute("aria-label")).toContain("0 open");
    expect(await screen.findByText(/Differences visible in Name/i)).toBeTruthy();
    expect(screen.getByText(/7 matching fields collapsed/i)).toBeTruthy();
    const comparison = screen.getByLabelText("Pair comparison");
    expect(comparison.querySelector(".grid-cols-2")).toBeTruthy();
    expect(screen.getByText("Name").className).toContain("col-span-2");
    expect((screen.getByText("Find/filter pairs").closest("details") as HTMLDetailsElement).open).toBe(false);
    expect(
      Array.from(comparison.querySelectorAll("div")).some((element) =>
        element.className.includes("[overflow-wrap:anywhere]")
      )
    ).toBe(true);
    expect(
      Array.from(comparison.querySelectorAll("div")).some((element) => element.className.includes("border-amber"))
    ).toBe(false);
    expect(
      Array.from(comparison.querySelectorAll("div")).some((element) => element.className.includes("bg-accent/45"))
    ).toBe(true);
    expect(screen.getAllByText("Address missing/different").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("Street/ZIP mismatch").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("Address missing/different")[0].closest(".grid")?.className).toContain("grid-cols-2");
    expect(screen.queryByText("Full address differs or is missing")).toBeNull();
    expect(screen.queryByText("Street/ZIP evidence does not match")).toBeNull();
    expect(screen.queryByText(/Why this 100% pair still needs review/i)).toBeNull();
    expect(screen.queryByText(/Match probability is the model score/i)).toBeNull();
    const mergeButton = screen.getByRole("button", { name: "Mark pair as Merge" });
    expect(mergeButton.getAttribute("title")).toBe("Hard conflict: merge requires a note and confirmation.");
    expect(mergeButton.className).toContain("border-amber");
    expect(mergeButton.className).toContain("bg-card");
    expect(mergeButton.className).not.toContain("bg-amber-50");
    expect(screen.getByText("Reviewer: reviewer@example.com")).toBeTruthy();
    expect(screen.getByText("Note: Called contractor and confirmed separate locations")).toBeTruthy();
    expect(screen.queryByLabelText("Select pair 1")).toBeNull();
    expect(screen.queryByRole("button", { name: /Bulk decide/i })).toBeNull();

    await userEvent.click(screen.getByText("Audit details"));
    await userEvent.type(
      screen.getByPlaceholderText(/Required for Defer/i),
      "Confirmed this hard conflict can be merged"
    );
    await userEvent.click(mergeButton);

    expect(confirm).toHaveBeenCalledWith(expect.stringContaining("Overwrite the existing Separate decision"));
    await waitFor(() => {
      expect(fetchMock.mock.calls.some(([url, init]) => String(url).includes("/api/review-decisions/") && init?.method === "PUT")).toBe(false);
    });
  });

  it("requires current reviewer identity when overwriting an existing decision", async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/api/runs/run_1/review-queue")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              total: 1,
              page: 1,
              page_size: 5000,
              columns: ["edge_id", "unique_id_l", "unique_id_r", "decision_reason"],
              rows: [
                {
                  edge_id: "SRC_1__SRC_2",
                  unique_id_l: "SRC_1",
                  unique_id_r: "SRC_2",
                  decision_reason: "strong_locator_with_weaker_name_similarity",
                  match_probability: "0.82",
                  hard_conflict: "false",
                  Name_l: "Acme Heating",
                  Name_r: "Acme Heating LLC",
                  review_decision: {
                    unique_id_l: "SRC_1",
                    unique_id_r: "SRC_2",
                    decision_reason: "strong_locator_with_weaker_name_similarity",
                    reviewer_action: "defer",
                    reviewer_note: "Existing note",
                    reviewer_email: "original@example.com",
                    decided_at_iso: "2026-06-04T00:00:00Z"
                  }
                }
              ],
              decisions: {}
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }
      if (url.includes("/api/review-decisions/run_1/SRC_1__SRC_2")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              decision: {
                unique_id_l: "SRC_1",
                unique_id_r: "SRC_2",
                decision_reason: "strong_locator_with_weaker_name_similarity",
                reviewer_action: "needs_research",
                reviewer_note: "Fresh research note",
                reviewer_email: "new-reviewer@example.com",
                decided_at_iso: "2026-06-04T00:00:00Z"
              },
              path: "C:\\project\\outputs\\run_1\\review_decisions.csv"
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }
      return Promise.resolve(new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } }));
    });
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(window, "confirm").mockReturnValue(true);

    renderPage();

    expect(await screen.findByText("Note: Existing note")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Mark pair as Needs research" }));
    expect(await screen.findByText(/Enter a reviewer name or email/i)).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toMatch(/Enter a reviewer name or email/i);
    expect(screen.getByText("Audit details").closest("details")?.getAttribute("open")).toBe("");
    const reviewerInput = screen.getByPlaceholderText("name or email");
    expect(reviewerInput.getAttribute("aria-invalid")).toBe("true");
    await waitFor(() => {
      expect(document.activeElement).toBe(reviewerInput);
    });
    expect(
      fetchMock.mock.calls.some(
        ([url, init]) => String(url).includes("/api/review-decisions/run_1/SRC_1__SRC_2") && init?.method === "PUT"
      )
    ).toBe(false);

    await userEvent.type(screen.getByPlaceholderText("name or email"), "new-reviewer@example.com");
    await userEvent.click(screen.getByRole("button", { name: "Mark pair as Needs research" }));
    expect((await screen.findAllByText(/Add a note explaining why this pair is marked Needs research/i)).length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText("Audit details").closest("details")?.getAttribute("open")).toBe("");
    const noteBox = screen.getByLabelText("Decision note");
    expect(noteBox.getAttribute("aria-invalid")).toBe("true");
    expect(noteBox.getAttribute("aria-describedby")).toContain("decision-error");
    await waitFor(() => {
      expect(document.activeElement).toBe(noteBox);
    });
    expect(
      fetchMock.mock.calls.some(
        ([url, init]) => String(url).includes("/api/review-decisions/run_1/SRC_1__SRC_2") && init?.method === "PUT"
      )
    ).toBe(false);

    await userEvent.type(screen.getByPlaceholderText(/Required for Defer/i), "Fresh research note");
    await waitFor(() => {
      expect(noteBox.getAttribute("aria-invalid")).toBeNull();
    });
    await userEvent.click(screen.getByRole("button", { name: "Mark pair as Needs research" }));

    await waitFor(() => {
      const call = fetchMock.mock.calls.find(
        ([url, init]) => String(url).includes("/api/review-decisions/run_1/SRC_1__SRC_2") && init?.method === "PUT"
      );
      expect(call).toBeTruthy();
      expect(JSON.parse(String(call?.[1]?.body))).toMatchObject({
        action: "needs_research",
        note: "Fresh research note",
        reviewer_email: "new-reviewer@example.com"
      });
    });
  });

  it("warns before revealing decisions when the review queue is larger than the loaded safety window", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("/api/runs/run_1/review-queue")) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                total: 5001,
                page: 1,
                page_size: 5000,
                columns: ["edge_id", "unique_id_l", "unique_id_r", "decision_reason"],
                rows: [
                  {
                    edge_id: "SRC_1__SRC_2",
                    unique_id_l: "SRC_1",
                    unique_id_r: "SRC_2",
                    decision_reason: "strong_locator_with_weaker_name_similarity",
                    match_probability: "0.82",
                    hard_conflict: "false",
                    Name_l: "Acme Heating",
                    Name_r: "Acme Heating LLC"
                  }
                ],
                decisions: {}
              }),
              { status: 200, headers: { "Content-Type": "application/json" } }
            )
          );
        }
        return Promise.resolve(new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } }));
      })
    );
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);

    renderPage();

    expect(await screen.findByText(/safety-limited browser window/i)).toBeTruthy();
    expect(screen.getByText(/Revealing review_decisions\.csv from this browser view requires confirmation/i)).toBeTruthy();
    expect(screen.queryByText(/decisions CSV export are disabled/i)).toBeNull();
    await userEvent.click(screen.getByText("Files"));
    expect(screen.queryByText("Handoff")).toBeNull();
    const revealButton = screen.getByRole("button", { name: "Reveal decisions CSV" }) as HTMLButtonElement;
    expect(revealButton.disabled).toBe(false);
    await userEvent.click(revealButton);
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining("loaded-window counts"));
  });

  it("offers a reset action when filters hide every review pair", async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (
        url.includes("/api/runs/run_1/review-queue") &&
        url.includes("probability_min=0.99") &&
        url.includes("has_phone=true")
      ) {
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
      if (url.includes("/api/runs/run_1/review-queue")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              total: 1,
              page: 1,
              page_size: 5000,
              columns: ["edge_id", "unique_id_l", "unique_id_r", "decision_reason"],
              rows: [
                {
                  edge_id: "SRC_1__SRC_2",
                  unique_id_l: "SRC_1",
                  unique_id_r: "SRC_2",
                  decision_reason: "strong_locator_with_weaker_name_similarity",
                  match_probability: "0.82",
                  hard_conflict: "false",
                  Name_l: "Acme Heating",
                  Name_r: "Acme Heating LLC"
                }
              ],
              decisions: {}
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }
      return Promise.resolve(new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } }));
    });
    vi.stubGlobal("fetch", fetchMock);
    localStorage.setItem("contractor-cleanup-review-state-run_1", JSON.stringify({ probabilityMin: "99", phoneEvidence: "true" }));

    renderPage();

    expect(await screen.findByText("No review pairs match the filters")).toBeTruthy();
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes("probability_min=0.99"))).toBe(true);
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes("has_phone=true"))).toBe(true);
    await userEvent.click(screen.getByRole("button", { name: "Reset filters" }));

    expect(await screen.findByText(/Differences visible in Name/i)).toBeTruthy();
    expect(screen.getByText(/Acme Heating \/ Acme Heating LLC/i)).toBeTruthy();
  });

  it("keeps reset filters visible when active filters still match rows", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        const url = String(input);
        const rows = [
          {
            edge_id: "SRC_1__SRC_2",
            unique_id_l: "SRC_1",
            unique_id_r: "SRC_2",
            decision_reason: "strong_locator_with_weaker_name_similarity",
            match_probability: "1.0",
            hard_conflict: "false",
            Name_l: "Acme Heating",
            Name_r: "Acme Heating LLC"
          },
          {
            edge_id: "SRC_3__SRC_4",
            unique_id_l: "SRC_3",
            unique_id_r: "SRC_4",
            decision_reason: "middle_or_high_splink_probability",
            match_probability: "0.82",
            hard_conflict: "false",
            Name_l: "Beta Solar",
            Name_r: "Beta Solar Inc"
          }
        ];
        if (url.includes("/api/runs/run_1/review-queue") && url.includes("probability_min=0.99")) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                total: 1,
                page: 1,
                page_size: 5000,
                columns: ["edge_id", "unique_id_l", "unique_id_r", "decision_reason"],
                rows: rows.slice(0, 1),
                decisions: {}
              }),
              { status: 200, headers: { "Content-Type": "application/json" } }
            )
          );
        }
        if (url.includes("/api/runs/run_1/review-queue")) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                total: 2,
                page: 1,
                page_size: 5000,
                columns: ["edge_id", "unique_id_l", "unique_id_r", "decision_reason"],
                rows,
                decisions: {}
              }),
              { status: 200, headers: { "Content-Type": "application/json" } }
            )
          );
        }
        return Promise.resolve(new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } }));
      })
    );
    localStorage.setItem("contractor-cleanup-review-state-run_1", JSON.stringify({ probabilityMin: "99" }));

    renderPage();

    expect(await screen.findByText("1 filtered")).toBeTruthy();
    expect(screen.getAllByText("Active").length).toBeGreaterThanOrEqual(1);
    const resetFilters = screen.getByRole("button", { name: "Reset filters" });
    expect(resetFilters).toBeTruthy();
    expect(resetFilters.className).toContain("px-2");
    expect((screen.getByText("Find/filter pairs").closest("details") as HTMLDetailsElement).open).toBe(false);
    expect((screen.getByText("More filters").closest("details") as HTMLDetailsElement).open).toBe(true);
    await userEvent.click(screen.getByRole("button", { name: "Reset filters" }));

    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "Reset filters" })).toBeNull();
    });
    expect(await screen.findByText(/Beta Solar \/ Beta Solar Inc/i)).toBeTruthy();
  });

  it("shows review queue API errors instead of treating them as empty work", async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/api/runs/run_1/review-queue")) {
        return Promise.resolve(
          new Response(JSON.stringify({ detail: "review_queue.csv could not be read" }), {
            status: 500,
            headers: { "Content-Type": "application/json" }
          })
        );
      }
      return Promise.resolve(new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } }));
    });
    vi.stubGlobal("fetch", fetchMock);

    renderPage();

    expect(await screen.findByText("Could not load review queue.")).toBeTruthy();
    expect(screen.getByText("review_queue.csv could not be read")).toBeTruthy();
    expect(screen.queryByText("No review pairs found")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));

    expect(fetchMock.mock.calls.filter(([url]) => String(url).includes("/api/runs/run_1/review-queue")).length).toBeGreaterThanOrEqual(3);
  });

  it("keeps draft notes tied to the selected pair", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("/api/runs/run_1/review-queue")) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                total: 2,
                page: 1,
                page_size: 5000,
                columns: ["edge_id", "unique_id_l", "unique_id_r", "decision_reason"],
                rows: [
                  {
                    edge_id: "SRC_1__SRC_2",
                    unique_id_l: "SRC_1",
                    unique_id_r: "SRC_2",
                    decision_reason: "strong_locator_with_weaker_name_similarity",
                    match_probability: "0.82",
                    hard_conflict: "false",
                    Name_l: "Acme Heating",
                    Name_r: "Acme Heating LLC"
                  },
                  {
                    edge_id: "SRC_3__SRC_4",
                    unique_id_l: "SRC_3",
                    unique_id_r: "SRC_4",
                    decision_reason: "middle_or_high_splink_probability",
                    match_probability: "0.76",
                    hard_conflict: "false",
                    Name_l: "Beta Solar",
                    Name_r: "Beta Solar Inc"
                  }
                ],
                decisions: {}
              }),
              { status: 200, headers: { "Content-Type": "application/json" } }
            )
          );
        }
        return Promise.resolve(new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } }));
      })
    );

    renderPage();

    await userEvent.click(await screen.findByText("Audit details"));
    const noteBox = screen.getByLabelText("Decision note") as HTMLTextAreaElement;
    await userEvent.type(noteBox, "Note for Acme");
    const betaRow = screen.getByText(/Beta Solar \/ Beta Solar Inc/i).closest('[role="button"]') as HTMLElement;
    await userEvent.click(betaRow);

    expect(noteBox.value).toBe("");

    await userEvent.type(noteBox, "Note for Beta");
    const acmeRow = screen.getByText(/Acme Heating \/ Acme Heating LLC/i).closest('[role="button"]') as HTMLElement;
    await userEvent.click(acmeRow);

    expect(noteBox.value).toBe("Note for Acme");
  });

  it("saves reviewer-selected merged result overrides with a merge decision", async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/api/runs/run_1/review-queue/SRC_1__SRC_2/context")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              edge_id: "SRC_1__SRC_2",
              canonical_ids: ["DOE_LOC_1", "DOE_LOC_2"],
              source_rows: [],
              edges: [],
              merge_preview: {
                source_count: 2,
                note: "",
                fields: [
                  {
                    column: "Name",
                    label: "Name",
                    default_value: "Acme Heating",
                    candidates: [
                      { unique_id: "SRC_1", source_row_number: "3", doe_unique_number: "DOE_1", value: "Acme Heating" },
                      { unique_id: "SRC_2", source_row_number: "4", doe_unique_number: "DOE_2", value: "Acme Heating LLC" }
                    ]
                  },
                  {
                    column: "Postal_Code",
                    label: "ZIP",
                    default_value: "95825",
                    candidates: [
                      { unique_id: "SRC_1", source_row_number: "3", doe_unique_number: "DOE_1", value: "95825" },
                      { unique_id: "SRC_2", source_row_number: "4", doe_unique_number: "DOE_2", value: "95826" }
                    ]
                  }
                ]
              }
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }
      if (url.includes("/api/runs/run_1/review-queue")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              total: 1,
              page: 1,
              page_size: 5000,
              columns: ["edge_id", "unique_id_l", "unique_id_r", "decision_reason"],
              rows: [
                {
                  edge_id: "SRC_1__SRC_2",
                  unique_id_l: "SRC_1",
                  unique_id_r: "SRC_2",
                  decision_reason: "strong_locator_with_weaker_name_similarity",
                  match_probability: "0.92",
                  hard_conflict: "false",
                  Name_l: "Acme Heating",
                  Name_r: "Acme Heating LLC",
                  Postal_Code_l: "95825",
                  Postal_Code_r: "95826"
                }
              ],
              decisions: {}
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }
      if (url.includes("/api/review-decisions/run_1/SRC_1__SRC_2") && init?.method === "PUT") {
        const body = JSON.parse(String(init.body));
        return Promise.resolve(
          new Response(
            JSON.stringify({
              decision: {
                unique_id_l: "SRC_1",
                unique_id_r: "SRC_2",
                decision_reason: "strong_locator_with_weaker_name_similarity",
                reviewer_action: "merge",
                reviewer_note: "",
                reviewer_email: "reviewer@example.com",
                decided_at_iso: "2026-06-04T00:00:00Z",
                field_overrides_json: JSON.stringify(body.field_overrides)
              },
              path: "C:\\project\\outputs\\run_1\\review_decisions.csv"
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }
      return Promise.resolve(new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } }));
    });
    vi.stubGlobal("fetch", fetchMock);
    localStorage.setItem("contractor-cleanup-reviewer", "reviewer@example.com");

    renderPage();

    expect(await screen.findByLabelText("Merged result")).toBeTruthy();
    await userEvent.type(await screen.findByPlaceholderText("Acme Heating"), "Acme Heating and Cooling");
    await userEvent.click(screen.getByRole("button", { name: "Use ZIP from Row 4 / DOE_2: 95826" }));
    await userEvent.click(screen.getByRole("button", { name: "Mark pair as Merge" }));

    await waitFor(() => {
      const call = fetchMock.mock.calls.find(
        ([url, init]) => String(url).includes("/api/review-decisions/run_1/SRC_1__SRC_2") && init?.method === "PUT"
      );
      expect(call).toBeTruthy();
      expect(JSON.parse(String(call?.[1]?.body))).toMatchObject({
        action: "merge",
        reviewer_email: "reviewer@example.com",
        field_overrides: {
          Name: "Acme Heating and Cooling",
          Postal_Code: "95826"
        }
      });
    });
  });

  it("starts on the first undecided pair when saved decisions are above it", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("/api/runs/run_1/review-queue")) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                total: 2,
                page: 1,
                page_size: 5000,
                columns: ["edge_id", "unique_id_l", "unique_id_r", "decision_reason"],
                rows: [
                  {
                    edge_id: "SRC_1__SRC_2",
                    unique_id_l: "SRC_1",
                    unique_id_r: "SRC_2",
                    decision_reason: "strong_locator_with_weaker_name_similarity",
                    match_probability: "0.82",
                    hard_conflict: "false",
                    Name_l: "Acme Heating",
                    Name_r: "Acme Heating LLC",
                    review_decision: {
                      unique_id_l: "SRC_1",
                      unique_id_r: "SRC_2",
                      decision_reason: "strong_locator_with_weaker_name_similarity",
                      reviewer_action: "merge",
                      reviewer_note: "",
                      reviewer_email: "reviewer@example.com",
                      decided_at_iso: "2026-06-04T00:00:00Z"
                    }
                  },
                  {
                    edge_id: "SRC_3__SRC_4",
                    unique_id_l: "SRC_3",
                    unique_id_r: "SRC_4",
                    decision_reason: "middle_or_high_splink_probability",
                    match_probability: "0.76",
                    hard_conflict: "false",
                    Name_l: "Beta Solar",
                    Name_r: "Beta Solar Inc"
                  }
                ],
                decisions: {}
              }),
              { status: 200, headers: { "Content-Type": "application/json" } }
            )
          );
        }
        return Promise.resolve(new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } }));
      })
    );

    renderPage();

    expect(await screen.findByText("Pair 2 of 2")).toBeTruthy();
    expect(screen.getByText(/Beta Solar \/ Beta Solar Inc/i)).toBeTruthy();
    expect(screen.queryByText("Undo saved decision")).toBeNull();
  });

  it("keeps queue rows visually quiet beside the active comparison", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("/api/runs/run_1/review-queue")) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                total: 3,
                page: 1,
                page_size: 5000,
                columns: ["edge_id", "unique_id_l", "unique_id_r", "decision_reason"],
                rows: [
                  {
                    edge_id: "SRC_1__SRC_2",
                    unique_id_l: "SRC_1",
                    unique_id_r: "SRC_2",
                    decision_reason: "middle_or_high_splink_probability",
                    match_probability: "0.99",
                    hard_conflict: "false",
                    Name_l: "Acme Heating",
                    Name_r: "Acme Heating LLC"
                  },
                  {
                    edge_id: "SRC_3__SRC_4",
                    unique_id_l: "SRC_3",
                    unique_id_r: "SRC_4",
                    decision_reason: "middle_or_high_splink_probability",
                    match_probability: "0.98",
                    hard_conflict: "false",
                    Name_l: "Beta Solar",
                    Name_r: "Beta Solar Inc"
                  },
                  {
                    edge_id: "SRC_5__SRC_6",
                    unique_id_l: "SRC_5",
                    unique_id_r: "SRC_6",
                    decision_reason: "high_name_similarity_with_locator_conflict",
                    match_probability: "0.97",
                    hard_conflict: "true",
                    Name_l: "Gamma Electric",
                    Name_r: "Gamma Electric Co"
                  }
                ],
                decisions: {}
              }),
              { status: 200, headers: { "Content-Type": "application/json" } }
            )
          );
        }
        return Promise.resolve(new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } }));
      })
    );

    renderPage();

    expect(await screen.findByText("Pair 1 of 3")).toBeTruthy();
    expect(screen.queryByText("Middle Or High Splink Probability", { selector: "span" })).toBeNull();
    expect(screen.queryByText("High Name Similarity With Locator Conflict", { selector: "span" })).toBeNull();
    expect(screen.getByLabelText("Hard conflict")).toBeTruthy();
    expect(
      Array.from(document.querySelectorAll("div")).some((element) =>
        element.className.includes("h-1.5") && element.className.includes("bg-primary")
      )
    ).toBe(false);
  });

  it("requires reviewer identity before saving a decision", async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/api/runs/run_1/review-queue")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              total: 1,
              page: 1,
              page_size: 5000,
              columns: ["edge_id", "unique_id_l", "unique_id_r", "decision_reason"],
              rows: [
                {
                  edge_id: "SRC_1__SRC_2",
                  unique_id_l: "SRC_1",
                  unique_id_r: "SRC_2",
                  decision_reason: "strong_locator_with_weaker_name_similarity",
                  match_probability: "0.82",
                  hard_conflict: "false",
                  Name_l: "Acme Heating",
                  Name_r: "Acme Heating LLC"
                }
              ],
              decisions: {}
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }
      void init;
      return Promise.resolve(new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } }));
    });
    vi.stubGlobal("fetch", fetchMock);

    renderPage();

    expect(await screen.findByText(/Differences visible in Name/i)).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Mark pair as Separate" }));

    expect(await screen.findByText(/Enter a reviewer name or email/i)).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toMatch(/Enter a reviewer name or email/i);
    expect(screen.getByText("Audit details").closest("details")?.getAttribute("open")).toBe("");
    const reviewerInput = screen.getByPlaceholderText("name or email");
    expect(reviewerInput.getAttribute("aria-invalid")).toBe("true");
    await waitFor(() => {
      expect(document.activeElement).toBe(reviewerInput);
    });
    expect(
      fetchMock.mock.calls.some(
        ([url, init]) => String(url).includes("/api/review-decisions/run_1/SRC_1__SRC_2") && init?.method === "PUT"
      )
    ).toBe(false);
  });

  it("shows downstream handoff wording when revealing a header-only decisions CSV", async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/api/review-decisions/run_1/export")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              path: "C:\\project\\outputs\\run_1\\review_decisions.csv",
              row_count: 0
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }
      if (url === "/api/reveal") {
        void init;
        return Promise.resolve(
          new Response(
            JSON.stringify({
              path: "C:\\project\\outputs\\run_1\\review_decisions.csv",
              revealed: "C:\\project\\outputs\\run_1"
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }
      if (url.includes("/api/runs/run_1/review-queue")) {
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
      return Promise.resolve(new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } }));
    });
    vi.stubGlobal("fetch", fetchMock);

    renderPage();

    expect(await screen.findByText("No review pairs found")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Reveal decisions CSV" }));

    expect(await screen.findByText("Decisions CSV is header-only.")).toBeTruthy();
    expect(screen.getByText(/handoff record for downstream apply\/publish/i)).toBeTruthy();
    expect(await screen.findByText(/Opened decisions CSV folder/i)).toBeTruthy();
  });

  it("disables finalization from the review queue when summary review remains open", async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "/api/runs/run_1") {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              id: "run_1",
              status: "complete",
              review_count: 1,
              decision_counts: {},
              warnings_count: 0,
              is_smoke: false
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }
      if (url.includes("/api/runs/run_1/review-queue")) {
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
      return Promise.resolve(new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } }));
    });
    vi.stubGlobal("fetch", fetchMock);

    renderPage();

    expect(await screen.findByText("No review pairs found")).toBeTruthy();
    const finalizeButton = screen.getByRole("button", { name: "Finalize unique CSV" });
    await waitFor(() => {
      expect((finalizeButton as HTMLButtonElement).disabled).toBe(true);
    });
    expect(finalizeButton.getAttribute("title")).toContain("1 review pairs still need Merge or Separate");
  });

  it("refreshes both visible review rows and count rows after saving a decision", async () => {
    const invalidateSpy = vi.spyOn(QueryClient.prototype, "invalidateQueries");
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/api/runs/run_1/review-queue")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              total: 1,
              page: 1,
              page_size: 5000,
              columns: ["edge_id", "unique_id_l", "unique_id_r", "decision_reason"],
              rows: [
                {
                  edge_id: "SRC_1__SRC_2",
                  unique_id_l: "SRC_1",
                  unique_id_r: "SRC_2",
                  decision_reason: "strong_locator_with_weaker_name_similarity",
                  match_probability: "0.82",
                  hard_conflict: "false",
                  Name_l: "Acme Heating",
                  Name_r: "Acme Heating LLC"
                }
              ],
              decisions: {}
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }
      if (url.includes("/api/review-decisions/run_1/SRC_1__SRC_2")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              decision: {
                unique_id_l: "SRC_1",
                unique_id_r: "SRC_2",
                decision_reason: "strong_locator_with_weaker_name_similarity",
                reviewer_action: "defer",
                reviewer_note: "",
                reviewer_email: "",
                decided_at_iso: "2026-06-04T00:00:00Z"
              },
              path: "C:\\project\\outputs\\run_1\\review_decisions.csv"
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }
      return Promise.resolve(new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } }));
    });
    vi.stubGlobal("fetch", fetchMock);
    localStorage.setItem("contractor-cleanup-reviewer", "reviewer@example.com");

    renderPage();

    expect(await screen.findByText(/Differences visible in Name/i)).toBeTruthy();
    expect(screen.getByLabelText(/Match probability 82 percent/i)).toBeTruthy();
    expect(screen.queryByText(/Score 82%/i)).toBeNull();
    expect(screen.queryByText("Probability", { selector: "div" })).toBeNull();
    const comparison = screen.getByLabelText("Pair comparison");
    const evidenceHeading = screen.getByRole("heading", { name: "Evidence" });
    const evidenceSection = evidenceHeading.closest("section");
    const decisionControls = document.querySelector('section[aria-label="Decision controls"]');
    const auditSection = document.querySelector('section[aria-label="Audit details"]');
    expect(decisionControls).toBeTruthy();
    expect(auditSection).toBeTruthy();
    expect(comparison.compareDocumentPosition(evidenceHeading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(evidenceHeading.compareDocumentPosition(decisionControls as Element) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(evidenceHeading.compareDocumentPosition(auditSection as Element) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(evidenceSection?.className).toContain("order-2");
    expect(evidenceSection?.className).toContain("md:order-none");
    expect((decisionControls as Element).className).toContain("order-3");
    expect((decisionControls as Element).className).toContain("pt-3");
    expect((decisionControls as Element).className).toContain("md:order-none");
    expect((auditSection as Element).className).toContain("order-4");
    expect((auditSection as Element).className).toContain("md:order-none");
    expect(screen.getByText("Audit details").closest("details")?.getAttribute("open")).toBeNull();
    const reviewerInput = screen.getByPlaceholderText("name or email");
    expect(screen.getByRole("button", { name: "Mark pair as Merge" }).compareDocumentPosition(reviewerInput) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect((decisionControls as Element).querySelectorAll(".grid-cols-2").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByRole("button", { name: "Mark pair as Merge" }).className).toContain("h-14");
    expect(screen.getByRole("button", { name: "Mark pair as Merge" }).className).not.toContain("text-muted-foreground");
    expect(screen.getByRole("button", { name: "Mark pair as Needs research" }).className).toContain("text-muted-foreground");
    expect(screen.getByRole("button", { name: "Mark pair as Defer" }).className).toContain("h-11");
    await userEvent.click(await screen.findByRole("button", { name: "Mark pair as Separate" }));
    const saveStatus = await screen.findByRole("status");

    expect(saveStatus.textContent).toContain("Saved: Separate");
    expect(saveStatus.className).toContain("inset-x-4");
    expect(saveStatus.className).toContain("sm:w-auto");

    await waitFor(() => {
      expect(fetchMock.mock.calls.filter(([url]) => String(url).includes("/api/runs/run_1/review-queue")).length).toBeGreaterThanOrEqual(4);
      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ["run", "run_1"] });
      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ["runs"] });
    });

    await userEvent.keyboard("u");

    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some(
          ([url, init]) => String(url).includes("/api/review-decisions/run_1/SRC_1__SRC_2") && init?.method === "DELETE"
        )
      ).toBe(true);
    });
  });
});
