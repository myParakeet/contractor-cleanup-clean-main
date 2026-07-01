import { ClipboardCheck, FileText, GitBranch, History, Home, ListChecks, Play, Settings2, Table2, type LucideIcon } from "lucide-react";

export type WorkflowDestination = {
  to: string;
  step: string;
  label: string;
  detail: string;
  icon: LucideIcon;
};

export const workflowDestinations: WorkflowDestination[] = [
  { to: "/", step: "01", label: "Dashboard", detail: "status, blockers, and latest run", icon: Home },
  { to: "/configure", step: "02", label: "Configure inputs", detail: "source identity and thresholds", icon: Settings2 },
  { to: "/run", step: "03", label: "Launch run", detail: "scope, command, and output contract", icon: Play },
  { to: "/runs", step: "04", label: "Output history", detail: "run folders, artifacts, and compare", icon: History }
];

export type RunSection = {
  key: string;
  label: string;
  detail: string;
  icon: LucideIcon;
};

export const runSections: RunSection[] = [
  { key: "overview", label: "Overview", detail: "handoff summary", icon: FileText },
  { key: "workbench", label: "Workbench", detail: "criteria lanes", icon: ClipboardCheck },
  { key: "clean", label: "Clean contractors", detail: "draft CSV rows", icon: Table2 },
  { key: "review", label: "Pair review", detail: "pair decisions", icon: ListChecks },
  { key: "clusters", label: "Clusters", detail: "grouping audit", icon: GitBranch }
];

export const focusedReviewSections = [
  runSections[1],
  runSections[3],
  runSections[0],
  runSections[2],
  runSections[4]
];

export const runSectionAliases: Record<string, string> = {
  "review-workbench": "workbench"
};

export function runSectionDetail(key: string) {
  return runSections.find((section) => section.key === key)?.detail || "";
}
