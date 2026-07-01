import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ConfigurePage } from "./ConfigurePage";

const longRawDatasetPath =
  "data\\raw\\current_dataset\\2026-2-17 FULL UPLOAD FILE - DOE Energy Skilled Recognized Contractors - Points of Interest.csv";
const longBlockingRationale =
  "Use normalized contractor name with postal code and street number to catch storefront duplicates without relying on broad web domains.";

const configPayload = {
  files: {
    "splink_current_dataset.yml": {
      path: "C:\\project\\config\\splink_current_dataset.yml",
      values: {
        source_controls: {
          raw_dataset_path: longRawDatasetPath
        },
        decision_policy: {
          auto_match_probability: 0.97,
          review_match_probability: 0.75
        },
        blocking_rules: [
          {
            name: "name_postal_street",
            columns: ["name_norm", "postal5", "street_number_norm"],
            description: longBlockingRationale
          }
        ]
      },
      metadata: {}
    },
    "survivor_rules.yml": {
      path: "C:\\project\\config\\survivor_rules.yml",
      values: {
        canonical_id_prefix: "DOE_LOC"
      },
      metadata: {}
    },
    "known_examples.yml": {
      path: "C:\\project\\config\\known_examples.yml",
      values: {
        known_match_groups: [
          {
            name: "example_same_location",
            source_doe_unique_numbers: ["SYNTH_DOE_001", "SYNTH_DOE_002"]
          }
        ],
        known_review_or_noncollapse_notes: [
          "Broad platform domains such as facebook.com should not drive automatic duplicate decisions."
        ]
      },
      metadata: {}
    }
  }
};

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <ConfigurePage />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("ConfigurePage", () => {
  it("shows a local parameter map for the long configuration workflow", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        const url = String(input);
        if (url === "/api/config") {
          return Promise.resolve(
            new Response(JSON.stringify(configPayload), { status: 200, headers: { "Content-Type": "application/json" } })
          );
        }
        if (url === "/api/runs") {
          return Promise.resolve(new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } }));
        }
        if (url === "/api/config/snapshots") {
          return Promise.resolve(
            new Response(JSON.stringify({ snapshots: [] }), { status: 200, headers: { "Content-Type": "application/json" } })
          );
        }
        return Promise.resolve(new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } }));
      })
    );

    renderPage();

    const sectionMap = await screen.findByRole("navigation", { name: "Parameter page sections" });

    expect(within(sectionMap).getByRole("link", { name: /Change ledger/i }).getAttribute("href")).toBe("#change-ledger");
    expect(within(sectionMap).getByRole("link", { name: /Verification/i }).getAttribute("href")).toBe("#verification");
    expect(within(sectionMap).getByRole("link", { name: /Baseline/i }).getAttribute("href")).toBe("#baseline");
    expect(within(sectionMap).getByRole("link", { name: /Snapshots/i }).getAttribute("href")).toBe("#snapshots");
    expect(within(sectionMap).getByRole("link", { name: /YAML bundles/i }).getAttribute("href")).toBe("#yaml-bundles");
    expect(screen.getByRole("region", { name: "Parameter verification" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "Editable YAML bundles" })).toBeTruthy();
  });

  it("shows an actionable config-load failure instead of a tiny badge", async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "/api/config") {
        return Promise.resolve(
          new Response(JSON.stringify({ detail: "config directory could not be read" }), {
            status: 500,
            headers: { "Content-Type": "application/json" }
          })
        );
      }
      if (url === "/api/runs") {
        return Promise.resolve(new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } }));
      }
      if (url === "/api/config/snapshots") {
        return Promise.resolve(
          new Response(JSON.stringify({ snapshots: [] }), { status: 200, headers: { "Content-Type": "application/json" } })
        );
      }
      return Promise.resolve(new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } }));
    });
    vi.stubGlobal("fetch", fetchMock);

    renderPage();

    expect(await screen.findByText("Configuration unavailable")).toBeTruthy();
    expect(screen.getByText("Could not load the editable configuration files. No parameters have been changed.")).toBeTruthy();
    expect(screen.getByText("config directory could not be read")).toBeTruthy();

    await userEvent.click(screen.getByRole("button", { name: "Retry" }));

    await waitFor(() => {
      expect(fetchMock.mock.calls.filter(([url]) => String(url) === "/api/config").length).toBeGreaterThanOrEqual(2);
    });
  });

  it("shows known examples as a read-first summary with advanced JSON editing collapsed", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        const url = String(input);
        if (url === "/api/config") {
          return Promise.resolve(
            new Response(JSON.stringify(configPayload), { status: 200, headers: { "Content-Type": "application/json" } })
          );
        }
        if (url === "/api/runs") {
          return Promise.resolve(new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } }));
        }
        if (url === "/api/config/snapshots") {
          return Promise.resolve(
            new Response(JSON.stringify({ snapshots: [] }), { status: 200, headers: { "Content-Type": "application/json" } })
          );
        }
        return Promise.resolve(new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } }));
      })
    );

    renderPage();

    await userEvent.click(await screen.findByRole("tab", { name: "known_examples" }));

    expect((await screen.findAllByText("Known Match Groups")).length).toBeGreaterThan(0);
    expect(screen.getByText("example_same_location")).toBeTruthy();
    expect(screen.getByText("SYNTH_DOE_001, SYNTH_DOE_002")).toBeTruthy();
    expect(screen.getByText("Edit known groups JSON")).toBeTruthy();
  });

  it("shows an inline parse error instead of saving invalid known-groups JSON into the draft", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        const url = String(input);
        if (url === "/api/config") {
          return Promise.resolve(
            new Response(JSON.stringify(configPayload), { status: 200, headers: { "Content-Type": "application/json" } })
          );
        }
        if (url === "/api/runs") {
          return Promise.resolve(new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } }));
        }
        if (url === "/api/config/snapshots") {
          return Promise.resolve(
            new Response(JSON.stringify({ snapshots: [] }), { status: 200, headers: { "Content-Type": "application/json" } })
          );
        }
        return Promise.resolve(new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } }));
      })
    );

    renderPage();

    await userEvent.click(await screen.findByRole("tab", { name: "known_examples" }));
    await userEvent.click(screen.getByText("Edit known groups JSON"));
    const textarea = document.querySelector("textarea.csv-mono") as HTMLTextAreaElement;

    fireEvent.change(textarea, { target: { value: "[{" } });

    expect((await screen.findByRole("alert")).textContent).toMatch(/Invalid JSON/i);
    expect(screen.getByText("0 unsaved changes")).toBeTruthy();
  });

  it("filters parameter cards and keeps a clear no-match state", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        const url = String(input);
        if (url === "/api/config") {
          return Promise.resolve(
            new Response(JSON.stringify(configPayload), { status: 200, headers: { "Content-Type": "application/json" } })
          );
        }
        if (url === "/api/runs") {
          return Promise.resolve(new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } }));
        }
        if (url === "/api/config/snapshots") {
          return Promise.resolve(
            new Response(JSON.stringify({ snapshots: [] }), { status: 200, headers: { "Content-Type": "application/json" } })
          );
        }
        return Promise.resolve(new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } }));
      })
    );

    renderPage();

    await userEvent.type(await screen.findByPlaceholderText("Search settings"), "review_match_probability");

    expect(await screen.findByText(/Review Match Probability/)).toBeTruthy();
    expect(screen.queryByText("Random-pair duplicate base rate")).toBeNull();

    await userEvent.clear(screen.getByPlaceholderText("Search settings"));
    await userEvent.type(screen.getByPlaceholderText("Search settings"), "not a setting");

    expect(await screen.findByText("No settings match the current search.")).toBeTruthy();
  });

  it("wraps long scalar settings and blocking-rule rationales in multiline controls", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        const url = String(input);
        if (url === "/api/config") {
          return Promise.resolve(
            new Response(JSON.stringify(configPayload), { status: 200, headers: { "Content-Type": "application/json" } })
          );
        }
        if (url === "/api/runs") {
          return Promise.resolve(new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } }));
        }
        if (url === "/api/config/snapshots") {
          return Promise.resolve(
            new Response(JSON.stringify({ snapshots: [] }), { status: 200, headers: { "Content-Type": "application/json" } })
          );
        }
        return Promise.resolve(new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } }));
      })
    );

    renderPage();

    const pathEditor = (await screen.findByDisplayValue(longRawDatasetPath)) as HTMLElement;
    const rationaleEditor = screen.getByDisplayValue(longBlockingRationale) as HTMLElement;

    expect(pathEditor.tagName).toBe("TEXTAREA");
    expect(pathEditor.className).toContain("min-h-20");
    expect(rationaleEditor.tagName).toBe("TEXTAREA");
    expect(screen.getByText("Rationale")).toBeTruthy();
  });

  it("shows exact YAML path and pending before-after values on edited settings", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        const url = String(input);
        if (url === "/api/config") {
          return Promise.resolve(
            new Response(JSON.stringify(configPayload), { status: 200, headers: { "Content-Type": "application/json" } })
          );
        }
        if (url === "/api/runs") {
          return Promise.resolve(new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } }));
        }
        if (url === "/api/config/snapshots") {
          return Promise.resolve(
            new Response(JSON.stringify({ snapshots: [] }), { status: 200, headers: { "Content-Type": "application/json" } })
          );
        }
        return Promise.resolve(new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } }));
      })
    );

    renderPage();

    expect(await screen.findByText("decision_policy.review_match_probability")).toBeTruthy();
    const reviewInput = Array.from(document.querySelectorAll<HTMLInputElement>('input[type="number"]')).find(
      (input) => input.value === "0.75"
    );
    expect(reviewInput).toBeTruthy();

    fireEvent.change(reviewInput as HTMLInputElement, { target: { value: "0.8" } });

    expect(await screen.findByText("Disk value")).toBeTruthy();
    expect(screen.getByText("Draft value")).toBeTruthy();
    expect(screen.getAllByText("0.75").length).toBeGreaterThan(0);
    expect(screen.getAllByText("0.8").length).toBeGreaterThan(0);
    expect(screen.getByText("1 unsaved changes")).toBeTruthy();
  });

  it("shows a grouped, auditable preview diff before saving", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        const url = String(input);
        if (url === "/api/config") {
          return Promise.resolve(
            new Response(JSON.stringify(configPayload), { status: 200, headers: { "Content-Type": "application/json" } })
          );
        }
        if (url === "/api/runs") {
          return Promise.resolve(new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } }));
        }
        if (url === "/api/config/snapshots") {
          return Promise.resolve(
            new Response(JSON.stringify({ snapshots: [] }), { status: 200, headers: { "Content-Type": "application/json" } })
          );
        }
        return Promise.resolve(new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } }));
      })
    );

    renderPage();

    expect(await screen.findByText("decision_policy.review_match_probability")).toBeTruthy();
    const reviewInput = Array.from(document.querySelectorAll<HTMLInputElement>('input[type="number"]')).find(
      (input) => input.value === "0.75"
    );
    expect(reviewInput).toBeTruthy();

    fireEvent.change(reviewInput as HTMLInputElement, { target: { value: "0.8" } });
    await userEvent.click(screen.getByRole("button", { name: "Preview diff" }));

    expect(await screen.findByText("Pending Diff")).toBeTruthy();
    expect(screen.getByText("1 pending change")).toBeTruthy();
    expect(screen.getByText("splink_current_dataset: 1")).toBeTruthy();
    expect(screen.getByText("Save-readiness check")).toBeTruthy();
    expect(screen.getAllByText("decision_policy.review_match_probability").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Disk value").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Draft value").length).toBeGreaterThan(0);
    expect(screen.getAllByText("0.75").length).toBeGreaterThan(0);
    expect(screen.getAllByText("0.8").length).toBeGreaterThan(0);
  });

  it("consolidates saved-parameter verification into one smoke-test handoff", async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === "/api/config" && init?.method === "PUT") {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              diff: [{ file: "splink_current_dataset.yml", path: "decision_policy.review_match_probability", before: 0.75, after: 0.8 }],
              backup_path: "C:\\project\\outputs\\config_snapshots\\20260604_130000"
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }
      if (url === "/api/config") {
        return Promise.resolve(
          new Response(JSON.stringify(configPayload), { status: 200, headers: { "Content-Type": "application/json" } })
        );
      }
      if (url === "/api/runs") {
        return Promise.resolve(new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } }));
      }
      if (url === "/api/config/snapshots") {
        return Promise.resolve(
          new Response(JSON.stringify({ snapshots: [] }), { status: 200, headers: { "Content-Type": "application/json" } })
        );
      }
      return Promise.resolve(new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } }));
    });
    vi.stubGlobal("fetch", fetchMock);

    renderPage();

    expect(await screen.findByText("decision_policy.review_match_probability")).toBeTruthy();
    const reviewInput = Array.from(document.querySelectorAll<HTMLInputElement>('input[type="number"]')).find(
      (input) => input.value === "0.75"
    );
    expect(reviewInput).toBeTruthy();
    fireEvent.change(reviewInput as HTMLInputElement, { target: { value: "0.8" } });
    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByText("Parameters saved")).toBeTruthy();
    expect(screen.getByText("Smoke verification")).toBeTruthy();
    expect(screen.getByText("Ready to launch")).toBeTruthy();
    expect(screen.getByText(/Backup snapshot:/)).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Run 500-row smoke test" })).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Run smoke test with these settings" })).toBeNull();
  });

  it("shows selected baseline run source fingerprint", async () => {
    const baselineRun = {
      id: "20260604_baseline_current_dataset_dedupe",
      label: "baseline",
      timestamp: "20260604",
      status: "complete",
      source_file:
        "data\\raw\\current_dataset\\2026-2-17 FULL UPLOAD FILE - DOE Energy Skilled Recognized Contractors - Points of Interest.csv",
      source_filename: "2026-2-17 FULL UPLOAD FILE - DOE Energy Skilled Recognized Contractors - Points of Interest.csv",
      source_sha256: "66304b5e3505abcdef66304b5e3505abcdef66304b5e3505abcdef66304b5e3505abcd",
      source_row_count: 4176,
      clean_row_count: 3818,
      review_count: 398,
      auto_duplicate_edges: 406,
      match_edge_count: 825,
      auto_merge_percent: 49.2,
      review_percent: 9.5,
      warnings_count: 6,
      warnings: [],
      review_decisions_count: 0,
      last_modified: "2026-06-04T00:00:00",
      path: "outputs/20260604_baseline_current_dataset_dedupe",
      configs: {
        "splink_current_dataset.yml": {
          decision_policy: {
            review_match_probability: 0.7
          }
        }
      }
    };
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        const url = String(input);
        if (url === "/api/config") {
          return Promise.resolve(
            new Response(JSON.stringify(configPayload), { status: 200, headers: { "Content-Type": "application/json" } })
          );
        }
        if (url === "/api/runs") {
          return Promise.resolve(new Response(JSON.stringify([baselineRun]), { status: 200, headers: { "Content-Type": "application/json" } }));
        }
        if (url === "/api/runs/20260604_baseline_current_dataset_dedupe") {
          return Promise.resolve(new Response(JSON.stringify(baselineRun), { status: 200, headers: { "Content-Type": "application/json" } }));
        }
        if (url === "/api/config/snapshots") {
          return Promise.resolve(
            new Response(JSON.stringify({ snapshots: [] }), { status: 200, headers: { "Content-Type": "application/json" } })
          );
        }
        return Promise.resolve(new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } }));
      })
    );

    renderPage();

    await userEvent.selectOptions(await screen.findByLabelText("Compare to baseline"), baselineRun.id);

    expect(await screen.findByText("Selected baseline run")).toBeTruthy();
    expect(screen.getByText(baselineRun.source_filename)).toBeTruthy();
    expect(screen.getAllByText(baselineRun.source_file).length).toBeGreaterThan(0);
    expect(screen.getByText(`SHA256 ${baselineRun.source_sha256}`)).toBeTruthy();
    expect(screen.getByText("Baseline from selected run:")).toBeTruthy();
  });

  it("lists saved parameter snapshots and restores one after confirmation", async () => {
    const snapshotFiles = [
      { name: "splink_current_dataset.yml", exists: true, size_bytes: 2048, last_modified: "2026-06-04T12:00:01+00:00" },
      { name: "survivor_rules.yml", exists: true, size_bytes: 1024, last_modified: "2026-06-04T12:00:01+00:00" },
      { name: "known_examples.yml", exists: false, size_bytes: null, last_modified: null }
    ];
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === "/api/config") {
        return Promise.resolve(
          new Response(JSON.stringify(configPayload), { status: 200, headers: { "Content-Type": "application/json" } })
        );
      }
      if (url === "/api/runs") {
        return Promise.resolve(new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } }));
      }
      if (url === "/api/config/snapshots") {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              snapshots: [
                {
                  id: "20260604_120000",
                  path: "C:\\project\\outputs\\config_snapshots\\20260604_120000",
                  created_at_iso: "2026-06-04T12:00:00+00:00",
                  source: "contractor-cleanup UI config save",
                  complete: true,
                  files: snapshotFiles
                }
              ]
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }
      if (url === "/api/config/snapshots/20260604_120000/restore") {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              snapshot: {
                id: "20260604_120000",
                path: "C:\\project\\outputs\\config_snapshots\\20260604_120000",
                created_at_iso: "2026-06-04T12:00:00+00:00",
                source: "contractor-cleanup UI config save",
                complete: true,
                files: snapshotFiles
              },
              restored_files: ["splink_current_dataset.yml", "survivor_rules.yml", "known_examples.yml"],
              backup_path: "C:\\project\\outputs\\config_snapshots\\20260604_121500",
              config: configPayload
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

    const restoreButton = await screen.findByRole("button", { name: "Restore snapshot 20260604_120000" });

    expect(screen.getByText("contractor-cleanup UI config save")).toBeTruthy();
    expect(screen.getByText("2 available / 3 expected")).toBeTruthy();
    expect(screen.getByText("3.0 KB")).toBeTruthy();
    expect(screen.getByText("1 missing file")).toBeTruthy();
    expect(screen.getByText("splink_current_dataset.yml")).toBeTruthy();
    expect(screen.getByText("known_examples.yml")).toBeTruthy();

    await userEvent.click(restoreButton);

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/config/snapshots/20260604_120000/restore",
        expect.objectContaining({ method: "POST" })
      );
    });
    expect(await screen.findByText("Parameters restored")).toBeTruthy();
    expect(screen.getByText("Restored snapshot: 20260604_120000")).toBeTruthy();
    expect(screen.getByText(/Previous config backup:/)).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Run 500-row smoke test" })).toHaveLength(1);
    expect(window.confirm).toHaveBeenCalledWith(expect.stringContaining("Current parameters will be backed up first"));
  });
});
