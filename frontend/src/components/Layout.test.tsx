import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useUiStore } from "../state/uiStore";
import { Layout } from "./Layout";

const primarySource = "C:\\Users\\operator\\project\\data\\raw\\current_dataset\\current.csv";
const alternateSource = "C:\\Users\\operator\\project\\data\\raw\\current_dataset\\new_upload.csv";

function renderLayout(initialPath = "/") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[initialPath]}>
        <Routes>
          <Route element={<Layout />}>
            <Route path="/" element={<div>Home child</div>} />
            <Route path="/runs/:runId/:tab?" element={<div>Run detail child</div>} />
            <Route path="/runs/:runId/review" element={<div>Review child</div>} />
          </Route>
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

beforeEach(() => {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: vi.fn(() => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn()
    }))
  });
  useUiStore.setState({
    shortcutsOpen: false,
    runDraft: {
      label: "",
      sourcePath: alternateSource,
      limitRows: "",
      encoding: ""
    }
  });
});

afterEach(() => {
  cleanup();
  document.body.style.pointerEvents = "";
  vi.restoreAllMocks();
});

describe("Layout", () => {
  it("shows the selected source candidate in the sidebar", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        const url = String(input);
        if (url === "/api/health") {
          return Promise.resolve(
            new Response(JSON.stringify({ status: "ok", version: "0.1.0", python_version: "3.11" }), {
              status: 200,
              headers: { "Content-Type": "application/json" }
            })
          );
        }
        if (url === "/api/runs") {
          return Promise.resolve(
            new Response(
              JSON.stringify([{ id: "latest_current_dataset_dedupe", label: "latest", review_count: 12 }]),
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

    renderLayout();

    expect(await screen.findByText("new_upload.csv")).toBeTruthy();
    expect(screen.getAllByText("Workflow").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Configure inputs").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Launch run").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Output history").length).toBeGreaterThan(0);
    expect(screen.getByText("Latest output")).toBeTruthy();
    expect(screen.getByText(/25 rows/)).toBeTruthy();
    expect(screen.getByText("SHA256 222222222222abcdef")).toBeTruthy();
    expect((await screen.findAllByText("Review queue")).length).toBeGreaterThan(0);
    expect(screen.getByText(/12 open pairs/)).toBeTruthy();
    expect(screen.getByText("Last run: 12 open review")).toBeTruthy();
  });

  it("opens keyboard help from the sidebar shortcut button", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        const url = String(input);
        if (url === "/api/health") {
          return Promise.resolve(
            new Response(JSON.stringify({ status: "ok", version: "0.1.0", python_version: "3.11" }), {
              status: 200,
              headers: { "Content-Type": "application/json" }
            })
          );
        }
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
                    path: alternateSource,
                    exists: true,
                    sha256: "222222222222abcdef",
                    encoding: "utf-8",
                    row_count: 25,
                    column_count: 3,
                    last_modified: "2026-06-04T01:00:00",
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

    renderLayout();

    await screen.findByText("new_upload.csv");
    await userEvent.click(screen.getAllByLabelText("Open keyboard shortcuts")[0]);

    expect(screen.getByText("Keyboard shortcuts")).toBeTruthy();
    expect(screen.getByText("Workflow map")).toBeTruthy();
    expect(screen.getByText("4 stops")).toBeTruthy();
    expect(screen.getAllByText("Dashboard").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Configure inputs").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Launch run").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Output history").length).toBeGreaterThan(0);
    expect(screen.getAllByText("source identity and thresholds").length).toBeGreaterThan(0);
    expect(screen.getAllByText("scope, command, and output contract").length).toBeGreaterThan(0);
    expect(screen.getByText("Global")).toBeTruthy();
    expect(screen.getByText("Open this shortcut sheet")).toBeTruthy();
    expect(screen.getByText("Review queue")).toBeTruthy();
    expect(screen.getAllByText("Undo the current or most recent review decision").length).toBeGreaterThan(0);
  });

  it("adds current run dossier links to keyboard help on run pages", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        const url = String(input);
        if (url === "/api/health") {
          return Promise.resolve(
            new Response(JSON.stringify({ status: "ok", version: "0.1.0", python_version: "3.11" }), {
              status: 200,
              headers: { "Content-Type": "application/json" }
            })
          );
        }
        if (url === "/api/runs") {
          return Promise.resolve(
            new Response(JSON.stringify([{ id: "latest_current_dataset_dedupe", label: "latest", review_count: 12 }]), {
              status: 200,
              headers: { "Content-Type": "application/json" }
            })
          );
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
                    path: alternateSource,
                    exists: true,
                    sha256: "222222222222abcdef",
                    encoding: "utf-8",
                    row_count: 25,
                    column_count: 3,
                    last_modified: "2026-06-04T01:00:00",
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

    renderLayout("/runs/latest_current_dataset_dedupe/overview");

    expect(await screen.findByText("Run detail child")).toBeTruthy();
    await userEvent.click(screen.getAllByLabelText("Open keyboard shortcuts")[0]);

    expect(screen.getByText("Current run dossier")).toBeTruthy();
    expect(screen.getByText("5 sections")).toBeTruthy();
    expect(screen.getByRole("link", { name: /Overview/i }).getAttribute("href")).toBe(
      "/runs/latest_current_dataset_dedupe/overview"
    );
    expect(screen.getByRole("link", { name: /Workbench/i }).getAttribute("href")).toBe(
      "/runs/latest_current_dataset_dedupe/workbench"
    );
    expect(screen.getByRole("link", { name: /Clean contractors/i }).getAttribute("href")).toBe(
      "/runs/latest_current_dataset_dedupe/clean"
    );
    expect(screen.getByRole("link", { name: /Clusters/i }).getAttribute("href")).toBe(
      "/runs/latest_current_dataset_dedupe/clusters"
    );
    expect(screen.getByRole("link", { name: /Overview/i }).getAttribute("aria-current")).toBe("page");
  });

  it("hides redundant source and review promos inside the focused review route", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        const url = String(input);
        if (url === "/api/health") {
          return Promise.resolve(
            new Response(JSON.stringify({ status: "ok", version: "0.1.0", python_version: "3.11" }), {
              status: 200,
              headers: { "Content-Type": "application/json" }
            })
          );
        }
        if (url === "/api/runs") {
          return Promise.resolve(
            new Response(
              JSON.stringify([{ id: "latest_current_dataset_dedupe", label: "latest", review_count: 12 }]),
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
                candidates: [primarySource, alternateSource],
                candidate_details: [
                  {
                    path: alternateSource,
                    exists: true,
                    sha256: "222222222222abcdef",
                    encoding: "utf-8",
                    row_count: 25,
                    column_count: 3,
                    last_modified: "2026-06-04T01:00:00",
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

    renderLayout("/runs/latest_current_dataset_dedupe/review");

    expect(await screen.findByText("Review child")).toBeTruthy();
    expect(screen.queryByText("Review queue")).toBeNull();
    expect(screen.queryByText(/12 open pairs/)).toBeNull();
    expect(screen.queryByText("Active source")).toBeNull();
    expect(screen.queryByText("new_upload.csv")).toBeNull();
    expect(screen.queryByText("Last run: 12 open review")).toBeNull();
    expect(screen.queryByLabelText("Mobile navigation")).toBeNull();
    expect(screen.queryByRole("link", { name: "Run history" })).toBeNull();
    expect(screen.getByRole("main").className).toContain("py-3");
    expect(screen.queryByRole("button", { name: "Shortcuts" })).toBeNull();
  });
});
