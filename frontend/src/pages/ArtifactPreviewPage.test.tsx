import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ArtifactPreviewPage } from "./ArtifactPreviewPage";

function renderPreview() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/runs/run_1/artifacts/match_edges.csv"]}>
        <Routes>
          <Route path="/runs/:runId/artifacts/:artifactName" element={<ArtifactPreviewPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("ArtifactPreviewPage", () => {
  it("renders a read-only generated CSV preview", async () => {
    const artifactPath = "C:\\project\\outputs\\run_1\\match_edges.csv";
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        const url = String(input);
        if (url === "/api/reveal") {
          return Promise.resolve(
            new Response(JSON.stringify({ path: artifactPath, revealed: "C:\\project\\outputs\\run_1" }), {
              status: 200,
              headers: { "Content-Type": "application/json" }
            })
          );
        }
        if (url.includes("/api/runs/run_1/artifacts/match_edges.csv/rows")) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                total: 2,
                page: 1,
                page_size: 100,
                columns: ["unique_id_l", "unique_id_r", "decision"],
                rows: [
                  { unique_id_l: "SRC_1", unique_id_r: "SRC_2", decision: "review" },
                  { unique_id_l: "SRC_3", unique_id_r: "SRC_4", decision: "auto_duplicate" }
                ]
              }),
              { status: 200, headers: { "Content-Type": "application/json" } }
            )
          );
        }
        if (url.includes("/api/runs/run_1/artifacts")) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                run_id: "run_1",
                artifacts: [
                  {
                    name: "match_edges.csv",
                    path: artifactPath,
                    kind: "csv",
                    size_bytes: 8192,
                    row_count: 825,
                    last_modified: "2026-06-04T10:05:00",
                    description: "All candidate pairs scored and classified by the pipeline."
                  },
                  {
                    name: "clean_contractors.csv",
                    path: "C:\\project\\outputs\\run_1\\clean_contractors.csv",
                    kind: "csv",
                    size_bytes: 4096,
                    row_count: 3818,
                    last_modified: "2026-06-04T10:08:00",
                    description: "Draft cleaned contractor rows before final review decisions are applied."
                  }
                ]
              }),
              { status: 200, headers: { "Content-Type": "application/json" } }
            )
          );
        }
        return Promise.resolve(new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } }));
      })
    );
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: vi.fn().mockResolvedValue(undefined) }
    });

    renderPreview();

    expect((await screen.findAllByText("match_edges.csv")).length).toBeGreaterThan(0);
    expect(await screen.findByText("All candidate pairs scored and classified by the pipeline.")).toBeTruthy();
    expect(screen.getAllByText("Audit").length).toBeGreaterThan(0);
    expect(screen.getByText("825")).toBeTruthy();
    expect(screen.getByText("Artifact context")).toBeTruthy();
    expect(screen.getByText("Generated artifact path")).toBeTruthy();
    expect(screen.getByText(artifactPath)).toBeTruthy();
    expect(screen.getByText("Adjacent CSV previews")).toBeTruthy();
    expect(screen.getByText("2 CSV")).toBeTruthy();
    const siblingLink = screen.getByText("clean_contractors.csv").closest("a") as HTMLAnchorElement;
    expect(siblingLink.getAttribute("href")).toBe("/runs/run_1/artifacts/clean_contractors.csv");
    await userEvent.click(screen.getByRole("button", { name: "Copy current artifact path" }));
    await waitFor(() => {
      expect(navigator.clipboard.writeText).toHaveBeenCalledWith(artifactPath);
    });
    expect(await screen.findByText("2 rows")).toBeTruthy();
    expect(screen.getByText("review")).toBeTruthy();
    expect(screen.getByText("auto_duplicate")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Open artifact folder" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Copy artifact path" })).toBeNull();
  });
});
