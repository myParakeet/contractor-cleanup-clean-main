import { describe, expect, it } from "vitest";
import { focusedReviewSections, runSectionAliases, runSections, workflowDestinations } from "./navigation";

describe("navigation metadata", () => {
  it("keeps the primary workflow as one ordered route map", () => {
    expect(workflowDestinations.map((item) => item.to)).toEqual(["/", "/configure", "/run", "/runs"]);
    expect(workflowDestinations.map((item) => item.step)).toEqual(["01", "02", "03", "04"]);
    expect(new Set(workflowDestinations.map((item) => item.label)).size).toBe(workflowDestinations.length);
    expect(workflowDestinations.every((item) => item.detail.length > 0)).toBe(true);
  });

  it("keeps stale run-section aliases pointed at valid sections", () => {
    const sectionKeys = new Set(runSections.map((item) => item.key));

    expect(sectionKeys).toEqual(new Set(["overview", "workbench", "clean", "review", "clusters"]));
    expect(runSectionAliases["review-workbench"]).toBe("workbench");
    expect(Object.values(runSectionAliases).every((target) => sectionKeys.has(target))).toBe(true);
    expect(focusedReviewSections.map((item) => item.key).slice(0, 2)).toEqual(["workbench", "review"]);
  });
});
