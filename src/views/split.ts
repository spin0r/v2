import { state } from "../appShell.ts";
import { splitTelegramCommands } from "../core/splitter.ts";
import type { SplitResult } from "../core/splitter.ts";
import { svgIcon } from "../utils.ts";

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function renderSplitStats(result: SplitResult): string {
  const remaining = result.chunks.filter((c) => !state.splitCopiedSet.has(c.index)).length;
  return `
    <span class="status-count">${result.totalChars.toLocaleString()} chars</span>
    <span class="status-count">${result.totalBlocks} ${result.totalBlocks === 1 ? "item" : "items"}</span>
    <span class="status-count accent">${result.chunks.length} ${result.chunks.length === 1 ? "message" : "messages"}</span>
    ${
      result.chunks.length > 0 && state.splitCopiedSet.size > 0
        ? `<span class="status-count">${remaining} left</span>`
        : ""
    }
  `;
}

export function renderSplitOutput(result: SplitResult): string {
  if (!result.chunks.length) {
    return `
      <div class="empty-state split-empty">
        <div class="empty-icon-box">${svgIcon("scissors")}</div>
        <h3>Nothing to split yet</h3>
        <p>Switch to the <strong>Editor</strong> tab and paste your <code>/s</code> and <code>/d</code> text. Messages split right before <code>/s</code> or <code>/d</code> so no command or Source link is ever cut in half.</p>
      </div>
    `;
  }

  return result.chunks
    .map((chunk) => {
      const copied = state.splitCopiedSet.has(chunk.index);
      const pct = Math.round((chunk.length / result.limit) * 100);
      const nearLimit = pct >= 95;
      return `
        <div class="split-chunk-card ${copied ? "is-copied" : ""}" data-chunk-idx="${chunk.index}">
          <div class="split-chunk-header">
            <div class="split-chunk-meta">
              <span class="split-part-badge">Part ${chunk.index} / ${result.chunks.length}</span>
              <span class="split-meta-pill">${chunk.itemsCount} ${chunk.itemsCount === 1 ? "item" : "items"}</span>
              <span class="split-meta-pill ${nearLimit ? "near-limit" : ""}">${chunk.length.toLocaleString()} / ${result.limit.toLocaleString()} chars</span>
              ${copied ? `<span class="split-cancelled-badge">✓ Copied · Cancelled</span>` : ""}
            </div>
            <div class="split-chunk-actions">
              ${
                copied
                  ? `<button class="action-btn" data-split-uncancel="${chunk.index}" title="Restore this part">Undo</button>`
                  : ""
              }
              <button class="action-btn ${copied ? "copied" : "primary"}" data-split-copy="${chunk.index}">
                ${svgIcon("copy")} ${copied ? "Copy again" : "Copy"}
              </button>
            </div>
          </div>
          <pre class="split-chunk-code">${escapeHtml(chunk.text)}</pre>
        </div>
      `;
    })
    .join("");
}

export function renderSplitView(_skipAnim: boolean): string {
  const result = splitTelegramCommands(state.splitInput, state.splitLimit);
  const lineCount = state.splitInput ? state.splitInput.split(/\r\n|\r|\n/).length : 1;
  const isEditor = state.splitTab === "editor";

  return `
    <div class="split-top-bar">
      <div class="split-top-inner">
        <div class="tabs">
          <button class="tab-btn ${isEditor ? "active" : ""}" data-split-tab="editor">Editor</button>
          <button class="tab-btn ${!isEditor ? "active" : ""}" data-split-tab="messages" id="split-tab-messages">
            Split (${result.chunks.length})
          </button>
        </div>

        <div class="split-toolbar-left">
          <label class="split-limit-label" for="split-limit-input">
            Max chars
            <input
              id="split-limit-input"
              class="split-limit-input"
              type="number"
              min="64"
              max="32768"
              step="1"
              value="${state.splitLimit}"
            />
          </label>
          <div class="split-stats" id="split-stats">
            ${renderSplitStats(result)}
          </div>
        </div>

        <div class="split-toolbar-actions">
          <button class="export-btn" id="split-reset-copied-btn" title="Uncancel all parts" ${state.splitCopiedSet.size === 0 ? 'style="display:none"' : ""}>
            Reset copied
          </button>
        </div>
      </div>
    </div>

    <main class="split-main">
      <div class="split-tab-panel ${isEditor ? "active" : ""}" id="split-panel-editor">
        <div class="split-editor-card split-editor-full">
          <div class="split-editor-header">
            <div class="split-editor-title">
              <span class="split-editor-dot"></span>
              <span>Editor</span>
            </div>
            <div class="split-editor-actions">
              <button class="split-mini-btn ${state.splitWrap ? "active" : ""}" id="split-wrap-btn" title="Toggle word wrap">
                Wrap
              </button>
              <button class="split-mini-btn" id="split-copy-editor-btn" title="Copy entire editor text">
                ${svgIcon("copy")} Copy
              </button>
              <button class="split-mini-btn" id="split-paste-btn" title="Paste from clipboard">
                Paste
              </button>
              <button class="split-mini-btn danger" id="split-clear-btn" title="Clear editor">
                Clear
              </button>
            </div>
          </div>
          <textarea
            id="split-input"
            class="split-textarea split-textarea-full ${state.splitWrap ? "wrap-on" : "wrap-off"}"
            spellcheck="false"
            placeholder="/s #tag Title&#10;&#10;&lt;a href=&quot;https://...&quot;&gt;Source&lt;/a&gt;&#10;/d https://..."
          >${escapeHtml(state.splitInput)}</textarea>
          <div class="split-editor-footer" id="split-editor-status">
            <span>Ln 1, Col 1</span>
            <span>${lineCount.toLocaleString()} ${lineCount === 1 ? "line" : "lines"} · ${state.splitInput.length.toLocaleString()} chars</span>
            <span class="split-saved-pill">Saved locally</span>
          </div>
        </div>
      </div>

      <div class="split-tab-panel ${!isEditor ? "active" : ""}" id="split-panel-messages">
        <div class="split-output" id="split-output">
          ${renderSplitOutput(result)}
        </div>
      </div>
    </main>
  `;
}
