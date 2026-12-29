import { state } from "../appShell.ts";
import { svgIcon } from "../utils.ts";

// ====== SIDEBAR NAV ======
function renderNav(): string {
  const isSearch = state.view === "search";
  const isHistory = state.view === "history";
  const isRss = state.view === "rss";

  const activeCount = state.fetchingCards.size + state.fetchingThreadPosts.size;
  let readyCount = 0;
  for (const c of state.completedCards.values()) {
    if (c.ok && (c.sendCommand || c.dlCommand)) readyCount++;
  }
  for (const c of state.completedThreadPosts.values()) {
    if (c.ok && (c.sendCommand || c.dlCommand)) readyCount++;
  }

  return `
  <aside class="sidebar">
    <div class="sidebar-brand">
      <div class="brand-left">
        ${svgIcon("viper").replace('<svg ', '<svg class="nav-logo-icon" ')}
        <span>Viper</span>
        <span class="nav-badge">v2</span>
      </div>
      <span class="kbd" title="Focus search">⌘K</span>
    </div>

    <div class="sidebar-section">
      <div class="sidebar-label">Workspace</div>
      <a class="nav-item ${isSearch ? "active" : ""}" id="nav-search">
        <span class="nav-item-left">${svgIcon("search")} Search</span>
        <span class="kbd">/</span>
      </a>
      <a class="nav-item ${isRss ? "active" : ""}" id="nav-rss">
        <span class="nav-item-left">📡 RSS Feed</span>
      </a>
      <a class="nav-item ${isHistory ? "active" : ""}" id="nav-history">
        <span class="nav-item-left">📜 History</span>
      </a>
      <a class="nav-item" href="/docs" target="_blank" rel="noopener">
        <span class="nav-item-left">↗ API Docs</span>
      </a>
    </div>

    <div class="sidebar-section">
      <div class="sidebar-label">Source</div>
      <div class="tabs">
        <button class="tab-btn ${state.tab === "vg" ? "active" : ""}" data-tab="vg" id="tab-vg">ViperGirls</button>
        <button class="tab-btn ${state.tab === "aps" ? "active" : ""}" data-tab="aps" id="tab-aps">APS</button>
      </div>
    </div>

    ${
      state.tab === "vg"
        ? `
    <div class="sidebar-section sidebar-section-forums">
      <div class="sidebar-label">VG Forums</div>
      <div class="forum-toggles">
        ${[
          { id: 238, name: "238 · Hardcore (Arch)" },
          { id: 268, name: "268 · Scene Photos" },
          { id: 302, name: "302 · Softcore Sets" },
          { id: 303, name: "303 · Artistic Sets" },
          { id: 304, name: "304 · Hardcore Sets" },
        ]
          .map(
            (f) => `
          <button class="forum-toggle ${state.vgForums.has(f.id) ? "active" : ""}" data-forum-id="${f.id}" id="forum-toggle-${f.id}" title="${f.name}">
            <span class="forum-dot"></span>
            <span class="forum-toggle-name">${f.name}</span>
          </button>
        `,
          )
          .join("")}
      </div>
    </div>`
        : ""
    }

    <div class="sidebar-footer">
      <div class="queue-pill">
        <span>Active jobs</span>
        <strong>${activeCount}</strong>
      </div>
      <div class="queue-pill">
        <span>Ready to copy</span>
        <strong>${readyCount}</strong>
      </div>
    </div>
  </aside>`;
}

export { renderNav };
