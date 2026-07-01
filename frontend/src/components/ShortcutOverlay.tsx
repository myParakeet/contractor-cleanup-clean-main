import * as Dialog from "@radix-ui/react-dialog";
import { Link, useLocation } from "react-router-dom";
import { ArrowRight, FileText, Keyboard, ListChecks, MousePointerClick, X } from "lucide-react";
import { Badge, Button, Card } from "./ui";
import { useUiStore } from "../state/uiStore";
import { runSectionAliases, runSections, workflowDestinations } from "../lib/navigation";
import { cn } from "../lib/utils";

const shortcutSections = [
  {
    title: "Global",
    icon: Keyboard,
    items: [
      ["?", "Open this shortcut sheet"]
    ]
  },
  {
    title: "Review queue",
    icon: ListChecks,
    items: [
      ["j / Down", "Move to the next review pair"],
      ["k / Up", "Move to the previous review pair"],
      ["m", "Mark the selected pair as merge"],
      ["s", "Mark the selected pair as separate"],
      ["r", "Mark the selected pair as needs research"],
      ["d", "Defer the selected pair"],
      ["u", "Undo the current or most recent review decision"]
    ]
  }
];

export function ShortcutOverlay() {
  const open = useUiStore((state) => state.shortcutsOpen);
  const setOpen = useUiStore((state) => state.setShortcutsOpen);
  const location = useLocation();
  const pathParts = location.pathname.split("/").filter(Boolean);
  const currentRunId = pathParts[0] === "runs" && pathParts[1] ? pathParts[1] : "";
  const rawRunSection = pathParts[2] === "artifacts" ? "overview" : pathParts[2] || "overview";
  const activeRunSection = runSectionAliases[rawRunSection] || rawRunSection;
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/35" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-50 max-h-[82vh] w-[min(94vw,760px)] -translate-x-1/2 -translate-y-1/2 overflow-auto">
          <Card className="p-5 shadow-soft">
            <div className="flex items-start justify-between gap-4">
              <div className="flex min-w-0 items-start gap-3">
                <div className="grid h-10 w-10 shrink-0 place-items-center rounded-lg border border-border bg-background">
                  <MousePointerClick className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <Dialog.Title className="text-lg font-semibold">Keyboard shortcuts</Dialog.Title>
                  <Dialog.Description className="mt-1 text-sm text-muted-foreground">
                    Workflow destinations and keyboard controls for the cleanup console.
                  </Dialog.Description>
                </div>
              </div>
              <Dialog.Close asChild>
                <Button variant="ghost" size="icon" aria-label="Close shortcuts">
                  <X className="h-4 w-4" />
                </Button>
              </Dialog.Close>
            </div>
            <div className="mt-5 grid gap-5">
              <section className="grid gap-3">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2 text-sm font-semibold">
                    <MousePointerClick className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                    Workflow map
                  </div>
                  <Badge tone="neutral">4 stops</Badge>
                </div>
                <div className="grid gap-2 md:grid-cols-2">
                  {workflowDestinations.map((item) => (
                    <Link
                      key={item.to}
                      to={item.to}
                      onClick={() => setOpen(false)}
                      className="grid min-w-0 grid-cols-[2rem_minmax(0,1fr)_auto] items-center gap-3 rounded-lg border border-border bg-background p-3 text-sm transition hover:border-foreground hover:bg-accent"
                    >
                      <span className="csv-mono grid h-8 w-8 place-items-center rounded-md border border-border bg-card text-[11px]" aria-hidden="true">
                        {item.step}
                      </span>
                      <span className="min-w-0">
                        <span className="flex items-center gap-2 font-semibold">
                          <item.icon className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                          {item.label}
                        </span>
                        <span className="mt-1 block truncate text-xs text-muted-foreground">{item.detail}</span>
                      </span>
                      <ArrowRight className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                    </Link>
                  ))}
                </div>
              </section>

              {currentRunId ? (
                <section className="grid gap-3">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-2 text-sm font-semibold">
                      <FileText className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                      <span className="min-w-0 truncate">Current run dossier</span>
                    </div>
                    <Badge tone="neutral">{runSections.length.toLocaleString()} sections</Badge>
                  </div>
                  <div className="grid gap-2 md:grid-cols-2">
                    {runSections.map((section) => (
                      <Link
                        key={section.key}
                        to={`/runs/${currentRunId}/${section.key}`}
                        onClick={() => setOpen(false)}
                        className={cn(
                          "grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded-lg border border-border bg-background p-3 text-sm transition hover:border-foreground hover:bg-accent",
                          activeRunSection === section.key && "border-primary"
                        )}
                        aria-current={activeRunSection === section.key ? "page" : undefined}
                      >
                        <span className="min-w-0">
                          <span className="flex min-w-0 items-center gap-2 font-semibold">
                            <section.icon className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                            <span className="min-w-0 truncate">{section.label}</span>
                          </span>
                          <span className="mt-1 block truncate text-xs text-muted-foreground">{section.detail}</span>
                        </span>
                        <ArrowRight className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                      </Link>
                    ))}
                  </div>
                </section>
              ) : null}

              {shortcutSections.map((section) => {
                const Icon = section.icon;
                return (
                  <section key={section.title} className="grid gap-2">
                    <div className="flex items-center gap-2 text-sm font-semibold">
                      <Icon className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                      {section.title}
                    </div>
                    <div className="grid gap-2">
                      {section.items.map(([key, text]) => (
                        <div
                          key={`${section.title}-${key}`}
                          className="grid grid-cols-[minmax(72px,100px)_minmax(0,1fr)] items-center gap-3 rounded-md bg-accent px-3 py-2"
                        >
                          <kbd className="csv-mono rounded border border-border bg-card px-2 py-1 text-center text-xs">{key}</kbd>
                          <span className="min-w-0 text-sm leading-5">{text}</span>
                        </div>
                      ))}
                    </div>
                  </section>
                );
              })}
            </div>
          </Card>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
