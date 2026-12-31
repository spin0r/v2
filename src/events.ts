import { bindTopNavEvents, bindNavEvents } from "./events/nav.ts";
import { bindRssEvents } from "./events/rss.ts";
import { bindCardEvents } from "./events/cards.ts";
import { bindModalEvents } from "./events/modal.ts";
import { bindSplitEvents } from "./events/split.ts";
import { copyAllCmdBlocks, exportSearchData } from "./appShell.ts";

export function bindShellNav(): void {
  const appEl = document.querySelector<HTMLElement>("#app");
  if (!appEl) return;
  bindTopNavEvents(appEl);
}

export function bindDockEvents(dockRoot: HTMLElement): void {
  dockRoot.querySelectorAll("[data-copy-all]").forEach((btn) =>
    btn.addEventListener("click", () => copyAllCmdBlocks()),
  );
  dockRoot.querySelectorAll("[data-export-all]").forEach((btn) =>
    btn.addEventListener("click", () => exportSearchData()),
  );
}

export function bindPanelEvents(view: "search" | "rss" | "history" | "split", panelEl: HTMLElement): void {
  if (view === "search") {
    bindNavEvents(panelEl);
    bindCardEvents(panelEl);
    bindModalEvents(panelEl);
  } else if (view === "rss") {
    bindRssEvents(panelEl);
    bindCardEvents(panelEl);
    bindModalEvents(panelEl);
  } else if (view === "history") {
    bindNavEvents(panelEl);
    bindCardEvents(panelEl);
    bindModalEvents(panelEl);
  } else if (view === "split") {
    bindSplitEvents(panelEl);
  }
}
