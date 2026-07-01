import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ArtifactTable } from "./ArtifactTable";

function renderTable() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <ArtifactTable
          runId="run_1"
          table="clean"
          title="clean_contractors.csv"
          filePath="C:\\project\\outputs\\run_1\\clean_contractors.csv"
          openReviewCount={8}
          resolvedReviewCount={2}
          warningsCount={1}
        />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("ArtifactTable", () => {
  it("highlights publication safety fields for clean contractors", async () => {
    const longGeneratedUrl =
      "https://example.energy.gov/contractors/DOE_LOC_000001/service-area/weatherization-and-clean-energy-upgrade-verification";
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === "/api/reveal") {
        return Promise.resolve(
          new Response(JSON.stringify({ path: "C:\\project\\outputs\\run_1\\clean_contractors.csv", revealed: "C:\\project\\outputs\\run_1" }), {
            status: 200,
            headers: { "Content-Type": "application/json" }
          })
        );
      }
      void init;
      return Promise.resolve(
        new Response(
          JSON.stringify({
            total: 1,
            page: 1,
            page_size: 100,
            columns: ["canonical_id", "Name", "website", "publication_status", "requires_review"],
            rows: [
              {
                canonical_id: "DOE_LOC_000001",
                Name: "Acme Heating",
                website: longGeneratedUrl,
                publication_status: "needs_review",
                requires_review: "True"
              }
            ]
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      );
    });
    vi.stubGlobal("fetch", fetchMock);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: vi.fn().mockResolvedValue(undefined) }
    });

    renderTable();

    expect(await screen.findByText(/Draft only - do not publish this file as-is/i)).toBeTruthy();
    expect(screen.getByText(/recorded in review_decisions.csv/i)).toBeTruthy();
    expect(await screen.findByText("Acme Heating")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Sort by canonical_id" }).closest("th")?.className).toContain("sticky");
    expect(screen.getByText("DOE_LOC_000001").closest("td")?.className).toContain("sticky");
    expect(screen.getByText(longGeneratedUrl).className).toContain("break-words");
    expect(screen.getByText(longGeneratedUrl).className).not.toContain("truncate");
    expect(screen.getByText("needs_review")).toBeTruthy();
    expect(screen.getByText("True")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open review queue" }).getAttribute("href")).toBe("/runs/run_1/review");

    await userEvent.click(screen.getByRole("button", { name: "Open draft folder" }));
    expect(fetchMock).toHaveBeenCalledWith("/api/reveal", expect.objectContaining({ method: "POST" }));
    expect(await screen.findByText(/Opened draft file folder/i)).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Copy draft path" }));
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(expect.stringContaining("clean_contractors.csv"));

    await userEvent.click(screen.getByRole("button", { name: "Search needs_review" }));
    await waitFor(() => {
      expect(fetchMock.mock.calls.some(([url]) => String(url).includes("q=needs_review"))).toBe(true);
    });
  });

  it("shows a visible error when Windows cannot open the draft file folder", async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === "/api/reveal") {
        void init;
        return Promise.resolve(
          new Response(JSON.stringify({ detail: "The folder could not be opened." }), {
            status: 500,
            headers: { "Content-Type": "application/json" }
          })
        );
      }
      void init;
      return Promise.resolve(
        new Response(
          JSON.stringify({
            total: 1,
            page: 1,
            page_size: 100,
            columns: ["canonical_id", "Name", "publication_status", "requires_review"],
            rows: [
              {
                canonical_id: "DOE_LOC_000001",
                Name: "Acme Heating",
                publication_status: "needs_review",
                requires_review: "True"
              }
            ]
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    renderTable();

    expect(await screen.findByText("Acme Heating")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Open draft folder" }));

    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByText(/Could not open draft file folder: The folder could not be opened./i)).toBeTruthy();
  });

  it("shows row preview API errors instead of an empty table state", async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      void init;
      return Promise.resolve(
        new Response(JSON.stringify({ detail: "CSV parser could not read match_edges.csv" }), {
          status: 500,
          headers: { "Content-Type": "application/json" }
        })
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    renderTable();

    expect(await screen.findByText("Table rows unavailable")).toBeTruthy();
    expect(screen.getByText("CSV parser could not read match_edges.csv")).toBeTruthy();
    expect(screen.queryByText("No rows")).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "Retry rows" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  });

  it("lets operators clear a filtered empty artifact table", async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      void init;
      const url = String(input);
      const filtered = url.includes("q=no-results");
      return Promise.resolve(
        new Response(
          JSON.stringify({
            total: filtered ? 0 : 1,
            page: 1,
            page_size: 100,
            columns: ["canonical_id", "Name", "publication_status", "requires_review"],
            rows: filtered
              ? []
              : [
                  {
                    canonical_id: "DOE_LOC_000001",
                    Name: "Acme Heating",
                    publication_status: "publishable",
                    requires_review: "False"
                  }
                ]
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    renderTable();

    expect(await screen.findByText("Acme Heating")).toBeTruthy();

    await userEvent.type(screen.getByLabelText("Search table"), "no-results");

    expect(await screen.findByText("No matching rows")).toBeTruthy();
    expect(screen.getByText(/No rows matched "no-results"/)).toBeTruthy();

    await userEvent.click(screen.getByRole("button", { name: "Clear search" }));

    await waitFor(() => expect(screen.queryByText("No matching rows")).toBeNull());
    expect(await screen.findByText("Acme Heating")).toBeTruthy();
  });
});
