import { renderNav } from "./components/nav.ts";
import { renderModal } from "./components/modal.ts";
import { renderHero, renderResults, doSearch, fetchAllResults } from "./views/search.ts";
import { renderHistoryView } from "./views/history.ts";
import { renderRssView } from "./views/rss.ts";
import { renderSplitView } from "./views/split.ts";
import { bindShellNav, bindPanelEvents, bindDockEvents } from "./events.ts";
import { bindModalEvents } from "./events/modal.ts";
import { bindCardEvents } from "./events/cards.ts";
import { toast, svgIcon, formatDate, copyText, getCmdText } from "./utils.ts";
import { apiSearch } from "./api.ts";
import type { FetchResult, SearchResult } from "./api.ts";
import { initScramble } from "./effects.ts";

// ====== STATE ======
export interface AppState {
  view: "search" | "history" | "rss" | "split";
  tab: "vg" | "aps";
  vgForums: Set<number>;
  query: string;
  loading: boolean;
  isNewSearchLoading: boolean;
  results: SearchResult[];
  page: number;
  totalPages: number;
  totalResults: number;
  modalData: FetchResult | null;
  directFetchLoading: boolean;
  directFetchResult: FetchResult | null;
  threadData: import("./api.ts").ThreadData | null;
  threadId?: string;
  threadSearchUrl?: string;
  threadPage: number;
  threadExtractingPost: number | null;
  threadExtractedPosts: Record<string, unknown>;
  historyLoading: boolean;
  historyResults: import("./api.ts").HistoryEntry[];
  historyPage: number;
  historyTotalPages: number;
  historyTotal: number;
  searchStartTime: number | null;
  searchElapsed: number | string;
  fetchingCards: Map<string | number, { extracted: number; total: number; phase: string }>;
  completedCards: Map<string | number, FetchResult>;
  scrapedCards: Map<string | number, { threadId: string; posts: Array<{ title: string; count: number }> }>;
  fetchingThreadPosts: Map<number, { extracted: number; total: number; phase: string }>;
  completedThreadPosts: Map<number, FetchResult>;
  rssLoading: boolean;
  rssEntries: import("./api.ts").RssEntry[];
  rssFeedTitle: string;
  rssFeedUpdated: string;
  rssError: string | null;
  visibleCategories: Set<number>;
  totalUnfiltered: number;
  forumCounts: Record<number, number>;
  resultFilterQuery: string;
  allResults: SearchResult[];
  allResultsLoaded: boolean;
  allResultsLoading: boolean;
  allResultsProgress: string;
  // Thread search cache: maps thread URL → cached data
  threadCache: Map<string, { threadData: import("./api.ts").ThreadData; threadId: string }>;
  threadPostsCache: Map<string, Map<number, import("./api.ts").FetchResult>>;
  splitInput: string;
  splitLimit: number;
  splitCopiedSet: Set<number>;
  splitWrap: boolean;
  splitTab: "editor" | "messages";
}

const SPLIT_STORAGE_KEYS = {
  input: "v2_split_input",
  limit: "v2_split_limit",
  copied: "v2_split_copied",
  wrap: "v2_split_wrap",
} as const;

export function saveSplitState(): void {
  try {
    localStorage.setItem(SPLIT_STORAGE_KEYS.input, state.splitInput);
    localStorage.setItem(SPLIT_STORAGE_KEYS.limit, String(state.splitLimit));
    localStorage.setItem(SPLIT_STORAGE_KEYS.copied, JSON.stringify([...state.splitCopiedSet]));
    localStorage.setItem(SPLIT_STORAGE_KEYS.wrap, state.splitWrap ? "1" : "0");
  } catch {
    /* ignore storage quota errors */
  }
}

function getInitialView(): AppState["view"] {
  if (typeof window !== "undefined") {
    const p = window.location.pathname;
    if (p === "/split" || p.startsWith("/split/")) return "split";
  }
  return "search";
}

export const state: AppState = {
  view: getInitialView(),
  tab: "vg",
  vgForums: (() => {
    try {
      const saved = localStorage.getItem("vgForums");
      if (saved) return new Set(JSON.parse(saved) as number[]);
    } catch {
      /* ignore */
    }
    return new Set([238, 268, 302, 303, 304]);
  })(),
  query: "",
  loading: false,
  isNewSearchLoading: false,
  results: [],
  page: 1,
  totalPages: 1,
  totalResults: 0,
  modalData: null,
  directFetchLoading: false,
  directFetchResult: null,
  threadData: null,
  threadPage: 0,
  threadExtractingPost: null,
  threadExtractedPosts: {},
  threadSearchUrl: undefined,
  historyLoading: false,
  historyResults: [],
  historyPage: 1,
  historyTotalPages: 1,
  historyTotal: 0,
  searchStartTime: null,
  searchElapsed: 0,
  fetchingCards: new Map(),
  completedCards: new Map(),
  scrapedCards: new Map(),
  fetchingThreadPosts: new Map(),
  completedThreadPosts: new Map(),
  rssLoading: false,
  rssEntries: [],
  rssFeedTitle: "",
  rssFeedUpdated: "",
  rssError: null,
  visibleCategories: new Set(),
  totalUnfiltered: 0,
  forumCounts: {},
  resultFilterQuery: "",
  allResults: [],
  allResultsLoaded: false,
  allResultsLoading: false,
  allResultsProgress: "",
  threadCache: new Map(),
  threadPostsCache: new Map(),
  splitInput: (() => {
    try {
      return localStorage.getItem(SPLIT_STORAGE_KEYS.input) || "";
    } catch {
      return "";
    }
  })(),
  splitLimit: (() => {
    try {
      const raw = parseInt(localStorage.getItem(SPLIT_STORAGE_KEYS.limit) || "4096", 10);
      return Number.isFinite(raw) && raw >= 64 ? raw : 4096;
    } catch {
      return 4096;
    }
  })(),
  splitCopiedSet: (() => {
    try {
      const raw = localStorage.getItem(SPLIT_STORAGE_KEYS.copied);
      if (raw) {
        const arr = JSON.parse(raw);
        if (Array.isArray(arr)) return new Set(arr.filter((n) => typeof n === "number"));
      }
    } catch {
      /* ignore */
    }
    return new Set<number>();
  })(),
  splitWrap: (() => {
    try {
      return localStorage.getItem(SPLIT_STORAGE_KEYS.wrap) !== "0";
    } catch {
      return true;
    }
  })(),
  splitTab: "editor",
};

let appEl: HTMLElement | null = null;
let lastView: string | null = null;

function parseCardSortKey(key: string | number): [number, number, number] {
  if (typeof key === "number") return [0, key, -1];
  const rssMatch = /^rss-(\d+)(?:-(\d+))?$/.exec(key);
  if (rssMatch) {
    return [1, parseInt(rssMatch[1], 10), rssMatch[2] !== undefined ? parseInt(rssMatch[2], 10) : -1];
  }
  const cardMatch = /^(\d+)(?:-(\d+))?$/.exec(key);
  if (cardMatch) {
    return [0, parseInt(cardMatch[1], 10), cardMatch[2] !== undefined ? parseInt(cardMatch[2], 10) : -1];
  }
  return [2, 0, 0];
}

function getCardTimestamp(group: number, primaryIdx: number): number | null {
  if (group === 0) {
    const item = (state.resultFilterQuery ? state.allResults[primaryIdx] : state.results[primaryIdx]) ?? state.results[primaryIdx];
    if (item?.timestamp) return item.timestamp * 1000;
  } else if (group === 1) {
    const entry = state.rssEntries[primaryIdx];
    if (entry?.dateText) {
      const ms = Date.parse(entry.dateText);
      if (!isNaN(ms)) return ms;
    }
  }
  return null;
}

function compareCardKeys(a: string | number, b: string | number): number {
  const [ga, pa, sa] = parseCardSortKey(a);
  const [gb, pb, sb] = parseCardSortKey(b);
  if (ga !== gb) return ga - gb;

  // Sort by date ascending (oldest -> newest: 3, 2, 1)
  const ta = getCardTimestamp(ga, pa);
  const tb = getCardTimestamp(gb, pb);
  if (ta !== null && tb !== null && ta !== tb) {
    return ta - tb;
  }

  // Fallback: reverse list order (3, 2, 1), keeping sub-posts (0-0, 0-1) in order
  if (pa !== pb) return pb - pa;
  return sa - sb;
}

// ====== COPY ALL CMD BLOCKS ======
export function copyAllCmdBlocks(): void {
  const allTexts: string[] = [];
  const sortedCards = [...state.completedCards.entries()].sort(([a], [b]) => compareCardKeys(a, b));
  for (const [, result] of sortedCards) {
    const text = getCmdText(result);
    if (text) allTexts.push(text);
  }

  // In thread view, only copy commands from the current page
  if (state.threadData) {
    const d = state.threadData;
    const currentPageStart = d.pages
      .slice(0, state.threadPage)
      .reduce((s, p) => s + p.posts.length, 0);
    const currentPageEnd = currentPageStart + (d.pages[state.threadPage]?.posts.length || 0);
    const sortedPosts = [...state.completedThreadPosts.entries()]
      .filter(([gidx]) => gidx >= currentPageStart && gidx < currentPageEnd)
      .sort(([a], [b]) => a - b);
    for (const [, result] of sortedPosts) {
      const text = getCmdText(result);
      if (text) allTexts.push(text);
    }
  } else {
    const sortedPosts = [...state.completedThreadPosts.entries()].sort(([a], [b]) => a - b);
    for (const [, result] of sortedPosts) {
      const text = getCmdText(result);
      if (text) allTexts.push(text);
    }
  }

  if (allTexts.length === 0) {
    toast("No commands to copy", "error");
    return;
  }
  copyText(allTexts.map((t) => t.trimEnd()).join("\n"));
}

// ====== EXPORT ======
export async function exportSearchData(): Promise<void> {
  // Thread view export
  if (state.threadData) {
    const d = state.threadData;
    const threadBaseUrl = (d.url || "").replace(/\/$/, "");
    const allPosts = d.pages.flatMap((page, pi) =>
      page.posts.map((p, i) => ({
        index: d.pages.slice(0, pi).reduce((s, pp) => s + pp.posts.length, 0) + i + 1,
        title: p.title || `Post #${i + 1}`,
        count: p.count || p.links?.length || 0,
        postId: p.postId,
        directLink: p.postId && threadBaseUrl
          ? `${threadBaseUrl}?p=${p.postId}&viewfull=1#post${p.postId}`
          : threadBaseUrl || undefined,
      }))
    );
    const exportData = {
      title: d.title,
      url: d.url,
      totalPages: d.totalPages,
      totalPosts: allPosts.length,
      exportedAt: new Date().toISOString(),
      posts: allPosts,
    };
    const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `viper-thread-${d.title.replace(/[^a-z0-9]/gi, "_").slice(0, 40)}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    toast(`Exported ${allPosts.length} posts from thread`, "success");
    return;
  }

  if (!state.results.length) {
    toast("No results to export", "error");
    return;
  }

  const btn = appEl?.querySelector("#export-btn") as HTMLButtonElement | null;
  if (btn) {
    btn.disabled = true;
    btn.innerHTML =
      '<div class="spinner" style="width:12px;height:12px;border-width:1.5px"></div> Exporting…';
  }

  const allResults: Array<{
    title: string;
    id: string;
    url: string;
    prefix: string;
    category: string;
    date: string;
  }> = [];
  const query = state.query;
  const tab = state.tab;
  const totalPages = state.totalPages;
  const forums = tab === "vg" ? [...state.vgForums] : undefined;

  try {
    for (let p = 1; p <= totalPages; p++) {
      toast(`Fetching page ${p}/${totalPages}…`, "success");
      const data = await apiSearch(tab, query, p, forums);
      const pageResults = (data.results || []).map((r) => ({
        title: r.title || "",
        id: r.sgenId || r.apsId || "",
        url: r.url || "",
        prefix: r.prefix || "",
        category: r.category || "",
        date: r.timestamp ? formatDate(r.timestamp) : r.dateText || "",
      }));
      allResults.push(...pageResults);
    }

    const exportData = {
      query,
      tab,
      totalResults: state.totalResults,
      totalPages,
      exportedAt: new Date().toISOString(),
      results: allResults,
    };
    const blob = new Blob([JSON.stringify(exportData, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `viper-search-${query.replace(/[^a-z0-9]/gi, "_")}-all.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    toast(
      `Exported ${allResults.length} results (${totalPages} pages)`,
      "success",
    );
  } catch (err) {
    toast(`Export failed: ${(err as Error).message}`, "error");
  }

  if (btn) {
    btn.disabled = false;
    btn.innerHTML = `${svgIcon("download")} Export`;
  }
}

export function renderFloatingDock(): string {
  if (state.view === "history" || state.view === "split") return "";

  let completedCount = 0;
  for (const c of state.completedCards.values()) {
    if (c.ok && (c.sendCommand || c.dlCommand)) completedCount++;
  }
  if (state.threadData) {
    const d = state.threadData;
    const currentPageStart = d.pages.slice(0, state.threadPage).reduce((s, p) => s + p.posts.length, 0);
    const currentPageEnd = currentPageStart + (d.pages[state.threadPage]?.posts.length || 0);
    for (const [gidx, c] of state.completedThreadPosts.entries()) {
      if (gidx >= currentPageStart && gidx < currentPageEnd && c.ok && (c.sendCommand || c.dlCommand)) {
        completedCount++;
      }
    }
  } else {
    for (const c of state.completedThreadPosts.values()) {
      if (c.ok && (c.sendCommand || c.dlCommand)) completedCount++;
    }
  }

  const activeCount = state.fetchingCards.size + state.fetchingThreadPosts.size;
  if (completedCount === 0 && activeCount === 0) return "";

  const canExport = state.view === "search" && (state.results.length > 0 || Boolean(state.threadData));

  return `
    <div class="floating-dock">
      <div class="floating-dock-count">
        ${completedCount > 0 ? `<strong>${completedCount}</strong> extracted` : ""}
        ${completedCount > 0 && activeCount > 0 ? " · " : ""}
        ${activeCount > 0 ? `<strong>${activeCount}</strong> running` : ""}
      </div>
      ${
        completedCount > 0
          ? `<button class="floating-dock-btn primary" data-copy-all title="Copy all extracted commands (Ctrl+Shift+C)">
              ${svgIcon("copy_all")} Copy All <span class="kbd" style="background:rgba(255,255,255,0.16);border-color:transparent;color:#fff">⌘⇧C</span>
            </button>`
          : ""
      }
      ${
        canExport
          ? `<button class="floating-dock-btn" data-export-all title="Export JSON">
              ${svgIcon("download")} Export
            </button>`
          : ""
      }
    </div>`;
}

// ====== RENDER ======
export function renderModalOnly(): void {
  if (!appEl) return;
  const modalRoot = appEl.querySelector<HTMLElement>("#modal-root");
  if (!modalRoot) {
    render();
    return;
  }
  if (!state.modalData) {
    const existing = modalRoot.querySelector<HTMLElement>("#modal-overlay");
    if (existing && !existing.classList.contains("closing")) {
      existing.classList.add("closing");
      setTimeout(() => {
        if (!state.modalData && modalRoot) {
          modalRoot.innerHTML = "";
        }
      }, 160);
      return;
    }
  }
  modalRoot.innerHTML = renderModal();
  bindModalEvents(modalRoot);
}

export function renderFilterResultsOnly(): void {
  if (!appEl) return;
  const container = appEl.querySelector<HTMLElement>("#results-content");
  if (!container) {
    render();
    return;
  }
  const html = renderResults(true);
  // Extract inner content of #results-content from renderResults
  const tpl = document.createElement("template");
  tpl.innerHTML = html;
  const nextContent = tpl.content.querySelector("#results-content");
  if (!nextContent) {
    render();
    return;
  }
  container.innerHTML = nextContent.innerHTML;
  bindCardEvents(container);
  const copyAllBtn = container.querySelector("#copy-all-btn");
  if (copyAllBtn) copyAllBtn.addEventListener("click", () => copyAllCmdBlocks());
  const exportBtn = container.querySelector("#export-btn");
  if (exportBtn) exportBtn.addEventListener("click", () => exportSearchData());
}

export function render(): void {
  if (!appEl) return;
  const sameView = lastView === state.view;
  lastView = state.view;

  // Initial mount of persistent app shell + 4 view panels
  if (!appEl.querySelector(".app-shell")) {
    appEl.innerHTML = `
      <div class="app-shell">
        ${renderNav()}
        <div class="workspace-main">
          <div class="view-panel ${state.view === "search" ? "active" : ""}" data-view="search"></div>
          <div class="view-panel ${state.view === "rss" ? "active" : ""}" data-view="rss"></div>
          <div class="view-panel ${state.view === "history" ? "active" : ""}" data-view="history"></div>
          <div class="view-panel ${state.view === "split" ? "active" : ""}" data-view="split"></div>
        </div>
      </div>
      <div id="dock-root">${renderFloatingDock()}</div>
      <div id="modal-root">${renderModal()}</div>
    `;
    bindShellNav();
  }

  const dockRoot = appEl.querySelector<HTMLElement>("#dock-root");
  const activePanel = appEl.querySelector<HTMLElement>(`.view-panel[data-view="${state.view}"]`);
  if (!activePanel || !dockRoot) return;

  // Keep top nav active pill & queue counter in sync without touching nav DOM
  appEl.querySelector<HTMLElement>("#nav-search")?.classList.toggle("active", state.view === "search");
  appEl.querySelector<HTMLElement>("#nav-rss")?.classList.toggle("active", state.view === "rss");
  appEl.querySelector<HTMLElement>("#nav-history")?.classList.toggle("active", state.view === "history");
  appEl.querySelector<HTMLElement>("#nav-split")?.classList.toggle("active", state.view === "split");

  const queuePill = appEl.querySelector<HTMLElement>(".top-nav .queue-pill");
  if (queuePill) {
    const activeCount = state.fetchingCards.size + state.fetchingThreadPosts.size;
    let readyCount = 0;
    for (const c of state.completedCards.values()) {
      if (c.ok && (c.sendCommand || c.dlCommand)) readyCount++;
    }
    for (const c of state.completedThreadPosts.values()) {
      if (c.ok && (c.sendCommand || c.dlCommand)) readyCount++;
    }
    queuePill.innerHTML = `${activeCount > 0 ? '<span class="status-dot-live"></span>' : ""}<span><strong>${activeCount}</strong> active</span><span style="opacity:0.35">·</span><span><strong>${readyCount}</strong> ready</span>`;
  }

  // Toggle active view panel instantaneously
  appEl.querySelectorAll<HTMLElement>(".view-panel").forEach((p) => {
    p.classList.toggle("active", p.dataset.view === state.view);
  });

  // Update dock
  dockRoot.innerHTML = renderFloatingDock();
  bindDockEvents(dockRoot);

  // If switching back to an already-mounted panel, keep its DOM intact (zero flicker!)
  const alreadyMounted = activePanel.dataset.mounted === "1";
  if (!sameView && alreadyMounted) {
    return;
  }

  // Fast in-place update when staying on search view (preserves search input focus)
  if (sameView && alreadyMounted && state.view === "search") {
    const mainEl = activePanel.querySelector<HTMLElement>("main");
    const commandHeader = activePanel.querySelector<HTMLElement>(".command-header");
    if (mainEl && commandHeader) {
      // Update search button state without wiping input focus
      const searchBtn = commandHeader.querySelector<HTMLButtonElement>("#search-btn");
      if (searchBtn) {
        searchBtn.disabled = state.isNewSearchLoading;
        searchBtn.innerHTML = state.isNewSearchLoading
          ? `<div class="spinner"></div> Searching… <span id="search-timer" class="timer-badge">${state.searchElapsed || "0.0"}s</span>`
          : `${svgIcon("arrow_right")} Search`;
      }
      // Update tabs & forum pills
      commandHeader.querySelectorAll<HTMLElement>(".tab-btn[data-tab]").forEach((b) => {
        b.classList.toggle("active", b.dataset.tab === state.tab);
      });
      const forumStrip = commandHeader.querySelector<HTMLElement>(".forum-pill-strip");
      if (forumStrip) {
        forumStrip.style.display = state.tab === "vg" ? "flex" : "none";
      }
      commandHeader.querySelectorAll<HTMLElement>(".forum-toggle[data-forum-id]").forEach((b) => {
        const id = parseInt(b.dataset.forumId || "0", 10);
        b.classList.toggle("active", state.vgForums.has(id));
      });
      // Update main results & dock
      mainEl.innerHTML = renderResults(true);
      dockRoot.innerHTML = renderFloatingDock();
      bindCardEvents(mainEl);
      bindModalEvents(mainEl);
      const exportBtn = mainEl.querySelector("#export-btn");
      if (exportBtn) exportBtn.addEventListener("click", () => exportSearchData());
      const copyAllBtn = mainEl.querySelector("#copy-all-btn");
      if (copyAllBtn) copyAllBtn.addEventListener("click", () => copyAllCmdBlocks());
      dockRoot.querySelectorAll("[data-copy-all]").forEach((btn) =>
        btn.addEventListener("click", () => copyAllCmdBlocks()),
      );
      dockRoot.querySelectorAll("[data-export-all]").forEach((btn) =>
        btn.addEventListener("click", () => exportSearchData()),
      );
      // Re-bind pagination, filter, and hint chips inside main
      const filterInput = mainEl.querySelector<HTMLInputElement>("#result-filter-input");
      if (filterInput) {
        filterInput.addEventListener("input", () => {
          state.resultFilterQuery = filterInput.value;
          if (filterInput.value.trim() && !state.allResultsLoaded && !state.allResultsLoading) {
            fetchAllResults();
          }
          renderFilterResultsOnly();
        });
        filterInput.addEventListener("keydown", (e) => {
          if (e.key === "Escape") {
            state.resultFilterQuery = "";
            filterInput.value = "";
            renderFilterResultsOnly();
          }
        });
      }
      const filterClear = mainEl.querySelector("#result-filter-clear");
      if (filterClear) {
        filterClear.addEventListener("click", () => {
          state.resultFilterQuery = "";
          render();
        });
      }
      mainEl.querySelectorAll<HTMLElement>(".filter-toggle[data-filter-forum]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const fid = parseInt(btn.dataset.filterForum || "0", 10);
          if (!fid) return;
          if (state.visibleCategories.has(fid)) {
            if (state.visibleCategories.size <= 1) {
              toast("At least one forum must be visible", "error");
              return;
            }
            state.visibleCategories.delete(fid);
          } else {
            state.visibleCategories.add(fid);
          }
          doSearch(state.query, 1, false);
        });
      });
      mainEl.querySelectorAll<HTMLElement>(".hint-chip").forEach((chip) => {
        chip.addEventListener("click", () => {
          const q = chip.dataset.hint || "";
          doSearch(q);
        });
      });
      const first = mainEl.querySelector("#first-page");
      const prev = mainEl.querySelector("#prev-page");
      const next = mainEl.querySelector("#next-page");
      const last = mainEl.querySelector("#last-page");
      const pageInput = mainEl.querySelector<HTMLInputElement>("#page-input");
      if (first) first.addEventListener("click", () => doSearch(state.query, 1, false));
      if (prev) prev.addEventListener("click", () => doSearch(state.query, state.page - 1, false));
      if (next) next.addEventListener("click", () => doSearch(state.query, state.page + 1, false));
      if (last) last.addEventListener("click", () => doSearch(state.query, state.totalPages, false));
      if (pageInput) {
        pageInput.addEventListener("keydown", (e) => {
          if (e.key === "Enter") {
            const p = Math.max(1, Math.min(parseInt(pageInput.value) || 1, state.totalPages));
            doSearch(state.query, p, false);
          }
        });
        pageInput.addEventListener("click", (e) => e.stopPropagation());
      }
      return;
    }
  }

  // Render only into the target view panel
  if (state.view === "rss") {
    activePanel.innerHTML = renderRssView(true);
  } else if (state.view === "split") {
    activePanel.innerHTML = renderSplitView(true);
  } else if (state.view === "history") {
    activePanel.innerHTML = renderHistoryView(true);
  } else {
    activePanel.innerHTML = `${renderHero(true)}<main>${renderResults(true)}</main>`;
  }
  activePanel.dataset.mounted = "1";
  bindPanelEvents(state.view, activePanel);
}

let keyboardShortcutsBound = false;

function bindKeyboardShortcuts(): void {
  if (keyboardShortcutsBound) return;
  keyboardShortcutsBound = true;

  document.addEventListener("keydown", (e) => {
    const target = e.target as HTMLElement | null;
    const isTyping = target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable);

    // Esc closes drawer
    if (e.key === "Escape" && state.modalData) {
      e.preventDefault();
      state.modalData = null;
      renderModalOnly();
      return;
    }

    // Cmd/Ctrl+K or '/' (when not typing) focuses search
    if (((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") || (e.key === "/" && !isTyping)) {
      e.preventDefault();
      if (state.view !== "search") {
        state.view = "search";
        render();
      }
      requestAnimationFrame(() => {
        const input = document.querySelector<HTMLInputElement>("#search-input");
        if (input) {
          input.focus();
          input.select();
        }
      });
      return;
    }

    // Cmd/Ctrl+Shift+C copies all extracted commands
    if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === "c") {
      e.preventDefault();
      copyAllCmdBlocks();
    }
  });
}

// ====== ENTRY POINT ======
export function renderApp(el: HTMLElement): void {
  appEl = el;
  initScramble(el);
  bindKeyboardShortcuts();
  window.addEventListener("popstate", () => {
    const p = window.location.pathname;
    state.view = p === "/split" || p.startsWith("/split/") ? "split" : "search";
    render();
  });
  render();
}
