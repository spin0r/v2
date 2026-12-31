import { state } from "../appShell.ts";
import { svgIcon } from "../utils.ts";

// ====== FLOATING GLASS TOP NAV ======
function renderNav(): string {
  const isSearch = state.view === "search";
  const isHistory = state.view === "history";
  const isRss = state.view === "rss";
  const isSplit = state.view === "split";

  const activeCount = state.fetchingCards.size + state.fetchingThreadPosts.size;
  let readyCount = 0;
  for (const c of state.completedCards.values()) {
    if (c.ok && (c.sendCommand || c.dlCommand)) readyCount++;
  }
  for (const c of state.completedThreadPosts.values()) {
    if (c.ok && (c.sendCommand || c.dlCommand)) readyCount++;
  }

  return `
  <div class="top-nav-wrap">
    <nav class="top-nav">
      <div class="brand-left" title="V2">
        <span class="brand-wordmark">V2<span class="brand-dot">.</span></span>
      </div>

      <div class="nav-pill-group">
        <a class="nav-item ${isSearch ? "active" : ""}" id="nav-search">
          ${svgIcon("search")} Search
        </a>
        <a class="nav-item ${isRss ? "active" : ""}" id="nav-rss">
          ${svgIcon("rss")} RSS
        </a>
        <a class="nav-item ${isHistory ? "active" : ""}" id="nav-history">
          ${svgIcon("history")} History
        </a>
        <a class="nav-item ${isSplit ? "active" : ""}" id="nav-split" href="/split">
          ${svgIcon("scissors")} Split
        </a>
      </div>

      <div class="nav-right">
        <div class="queue-pill" title="Background extractions &amp; ready commands">
          ${activeCount > 0 ? '<span class="status-dot-live"></span>' : ""}
          <span><strong>${activeCount}</strong> active</span>
          <span style="opacity:0.35">·</span>
          <span><strong>${readyCount}</strong> ready</span>
        </div>
      </div>
    </nav>
  </div>`;
}

export { renderNav };
