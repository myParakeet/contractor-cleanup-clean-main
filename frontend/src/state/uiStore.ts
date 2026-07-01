import { create } from "zustand";

type Theme = "light" | "dark" | "system";

type UiState = {
  theme: Theme;
  shortcutsOpen: boolean;
  runDraft: {
    label: string;
    sourcePath: string;
    limitRows: string;
    encoding: string;
  };
  setTheme: (theme: Theme) => void;
  setShortcutsOpen: (open: boolean) => void;
  setRunDraft: (draft: Partial<UiState["runDraft"]>) => void;
};

const storedTheme = (localStorage.getItem("contractor-cleanup-theme") as Theme | null) || "system";

export const useUiStore = create<UiState>((set) => ({
  theme: storedTheme,
  shortcutsOpen: false,
  runDraft: {
    label: "",
    sourcePath: "",
    limitRows: "",
    encoding: ""
  },
  setTheme: (theme) => {
    localStorage.setItem("contractor-cleanup-theme", theme);
    set({ theme });
  },
  setShortcutsOpen: (open) => set({ shortcutsOpen: open }),
  setRunDraft: (draft) =>
    set((state) => ({
      runDraft: { ...state.runDraft, ...draft }
    }))
}));

export function applyTheme(theme: Theme) {
  const prefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
  const dark = theme === "dark" || (theme === "system" && prefersDark);
  document.documentElement.classList.toggle("dark", dark);
}
