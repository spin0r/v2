import { state, render } from "../appShell.ts";
import { svgIcon, toast } from "../utils.ts";
import { apiHistory } from "../api.ts";
import { renderSkeleton } from "./search.ts";

// ====== HISTORY VIEW ======
function formatTimestamp(ts: string): string {
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function renderHistoryCard(h: import("../api.ts").HistoryEntry, idx: number): string {
  const delay = Math.min(idx * 40, 400);
  const srcBadge = h.source === "vg"
    ? '<span class="result-prefix">VG</span>'
    : '<span class="result-prefix">APS</span>';
  return `
  <div class="result-card fade-in" style="animation-delay:${delay}ms" data-history-idx="${idx}">
    <span class="result-index">${(state.historyPage - 1) * 20 + idx + 1}</span>
    <div class="result-body">
      <div class="result-title" title="${h.title}">${h.title}</div>
      <div class="result-meta">
        ${srcBadge}
        <span class="result-id glitch" data-effect="scramble" title="${h.extracted}/${h.total} images">${h.extracted}/${h.total} images</span>
        ${h.services ? `<span class="result-prefix">${h.services}</span>` : ""}
        <span class="result-date">${formatTimestamp(h.timestamp)}</span>
      </div>
    </div>
    <div class="result-actions">
      ${h.pasteUrl ? `<button class="action-btn" data-open="${h.pasteUrl}" title="Open paste">${svgIcon("external")}</button>` : ""}
      <button class="action-btn primary" data-hview="${idx}">View</button>
    </div>
  </div>`;
}

function renderHistoryView(_skipAnim: boolean): string {
  const header = `
  <header class="topbar">
    <button class="sidebar-toggle-btn" data-toggle-sidebar title="${state.sidebarHidden ? "Show sidebar (Ctrl+B)" : "Hide sidebar (Ctrl+B)"}">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="18" x="3" y="3" rx="2"/><path d="M9 3v18"/></svg>
    </button>
    <div class="status-info" style="flex:1">
      <strong style="color:var(--text);font-size:13.5px">History</strong>
      <span>All previously extracted threads</span>
    </div>
  </header>`;

  let body: string;
  if (state.historyLoading) {
    body = `<div class="results-list">${renderSkeleton()}</div>`;
  } else if (!state.historyResults.length) {
    body = `
      <div class="empty-state">
        <div class="icon">📜</div>
        <h3>No history yet</h3>
        <p>Extract some threads and they'll appear here.</p>
      </div>`;
  } else {
    body = `
      <div class="status-bar fade-in">
        <div class="status-info">
          <span class="status-count">${state.historyTotal}</span>
          <span>extractions</span>
        </div>
        <div class="status-actions">
          <div class="pagination">
            <button class="icon-btn" id="hist-prev" ${state.historyPage <= 1 ? "disabled" : ""}>${svgIcon("chevron_left")}</button>
            <span class="page-info">${state.historyPage} / ${state.historyTotalPages}</span>
            <button class="icon-btn" id="hist-next" ${state.historyPage >= state.historyTotalPages ? "disabled" : ""}>${svgIcon("chevron_right")}</button>
          </div>
        </div>
      </div>
      <div class="results-list">
        ${state.historyResults.map((h, i) => renderHistoryCard(h, i)).join("")}
      </div>`;
  }

  return header + `<main>${body}</main>`;
}

async function fetchHistory(page = 1): Promise<void> {
  state.historyLoading = true;
  state.historyPage = page;
  render();
  try {
    const data = await apiHistory(page);
    state.historyResults = data.results || [];
    state.historyTotal = data.total || 0;
    state.historyTotalPages = data.totalPages || 1;
    state.historyPage = data.page || 1;
  } catch (err) {
    toast(`History failed: ${(err as Error).message}`, "error");
  }
  state.historyLoading = false;
  render();
}

export { renderHistoryView, fetchHistory };
