import { state, saveSplitState } from "../appShell.ts";
import { splitTelegramCommands } from "../core/splitter.ts";
import { renderSplitOutput, renderSplitStats } from "../views/split.ts";
import { copyText, toast } from "../utils.ts";

let splitTimer: number | null = null;

function updateEditorStatus(appEl: HTMLElement, textarea: HTMLTextAreaElement): void {
  const statusEl = appEl.querySelector<HTMLElement>("#split-editor-status");
  if (!statusEl) return;

  const val = textarea.value;
  const selStart = textarea.selectionStart || 0;
  const selEnd = textarea.selectionEnd || 0;
  const before = val.slice(0, selStart);
  const linesBefore = before.split(/\r\n|\r|\n/);
  const ln = linesBefore.length;
  const col = linesBefore[linesBefore.length - 1].length + 1;
  const totalLines = val ? val.split(/\r\n|\r|\n/).length : 1;
  const selLen = Math.abs(selEnd - selStart);

  statusEl.innerHTML = `
    <span>Ln ${ln}, Col ${col}${selLen > 0 ? ` (${selLen.toLocaleString()} selected)` : ""}</span>
    <span>${totalLines.toLocaleString()} ${totalLines === 1 ? "line" : "lines"} · ${val.length.toLocaleString()} chars</span>
    <span class="split-saved-pill">Saved locally</span>
  `;
}

function refreshSplitOutput(appEl: HTMLElement, renderOutputNow = true): void {
  const result = splitTelegramCommands(state.splitInput, state.splitLimit);
  const statsEl = appEl.querySelector<HTMLElement>("#split-stats");
  const tabMsgBtn = appEl.querySelector<HTMLElement>("#split-tab-messages");
  const outputEl = appEl.querySelector<HTMLElement>("#split-output");
  const resetBtn = appEl.querySelector<HTMLButtonElement>("#split-reset-copied-btn");

  if (statsEl) statsEl.innerHTML = renderSplitStats(result);
  if (tabMsgBtn) tabMsgBtn.textContent = `Split (${result.chunks.length})`;
  if (resetBtn) {
    resetBtn.style.display = state.splitCopiedSet.size > 0 ? "" : "none";
  }
  if (renderOutputNow && outputEl) {
    outputEl.innerHTML = renderSplitOutput(result);
    bindChunkButtons(appEl, outputEl);
  }
}

function scheduleSplitRefresh(appEl: HTMLElement): void {
  if (splitTimer !== null) window.clearTimeout(splitTimer);
  splitTimer = window.setTimeout(() => {
    splitTimer = null;
    refreshSplitOutput(appEl, state.splitTab === "messages");
  }, 80);
}

function bindChunkButtons(appEl: HTMLElement, container: HTMLElement): void {
  container.querySelectorAll<HTMLButtonElement>("[data-split-copy]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const idx = parseInt(btn.dataset.splitCopy || "0", 10);
      if (!idx) return;
      const result = splitTelegramCommands(state.splitInput, state.splitLimit);
      const chunk = result.chunks.find((c) => c.index === idx);
      if (!chunk) return;
      state.splitCopiedSet.add(idx);
      saveSplitState();
      copyText(chunk.text);
      refreshSplitOutput(appEl, true);
    });
  });

  container.querySelectorAll<HTMLButtonElement>("[data-split-uncancel]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const idx = parseInt(btn.dataset.splitUncancel || "0", 10);
      if (!idx) return;
      state.splitCopiedSet.delete(idx);
      saveSplitState();
      refreshSplitOutput(appEl, true);
    });
  });
}

export function bindSplitEvents(appEl: HTMLElement): void {
  appEl.querySelectorAll<HTMLElement>("[data-split-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const next = btn.dataset.splitTab === "messages" ? "messages" : "editor";
      if (state.splitTab === next) return;
      state.splitTab = next;

      appEl.querySelectorAll<HTMLElement>("[data-split-tab]").forEach((b) => {
        b.classList.toggle("active", b.dataset.splitTab === next);
      });
      appEl.querySelector<HTMLElement>("#split-panel-editor")?.classList.toggle("active", next === "editor");
      appEl.querySelector<HTMLElement>("#split-panel-messages")?.classList.toggle("active", next === "messages");

      if (next === "messages") {
        refreshSplitOutput(appEl, true);
      } else {
        appEl.querySelector<HTMLTextAreaElement>("#split-input")?.focus();
      }
    });
  });

  const textarea = appEl.querySelector<HTMLTextAreaElement>("#split-input");
  const limitInput = appEl.querySelector<HTMLInputElement>("#split-limit-input");
  const pasteBtn = appEl.querySelector<HTMLButtonElement>("#split-paste-btn");
  const copyEditorBtn = appEl.querySelector<HTMLButtonElement>("#split-copy-editor-btn");
  const clearBtn = appEl.querySelector<HTMLButtonElement>("#split-clear-btn");
  const wrapBtn = appEl.querySelector<HTMLButtonElement>("#split-wrap-btn");
  const resetCopiedBtn = appEl.querySelector<HTMLButtonElement>("#split-reset-copied-btn");
  const outputEl = appEl.querySelector<HTMLElement>("#split-output");

  if (textarea) {
    const onTextChange = () => {
      state.splitInput = textarea.value;
      state.splitCopiedSet.clear();
      saveSplitState();
      updateEditorStatus(appEl, textarea);
      scheduleSplitRefresh(appEl);
    };

    textarea.addEventListener("input", onTextChange);
    textarea.addEventListener("keyup", () => updateEditorStatus(appEl, textarea));
    textarea.addEventListener("click", () => updateEditorStatus(appEl, textarea));
    textarea.addEventListener("select", () => updateEditorStatus(appEl, textarea));

    textarea.addEventListener("keydown", (e) => {
      if (e.key === "Tab") {
        e.preventDefault();
        if (!document.execCommand("insertText", false, "  ")) {
          const start = textarea.selectionStart;
          const end = textarea.selectionEnd;
          textarea.setRangeText("  ", start, end, "end");
          onTextChange();
        }
      }
    });
  }

  if (limitInput) {
    limitInput.addEventListener("input", () => {
      const parsed = parseInt(limitInput.value, 10);
      state.splitLimit = Number.isFinite(parsed) && parsed >= 64 ? parsed : 4096;
      state.splitCopiedSet.clear();
      saveSplitState();
      scheduleSplitRefresh(appEl);
    });
  }

  if (wrapBtn && textarea) {
    wrapBtn.addEventListener("click", () => {
      state.splitWrap = !state.splitWrap;
      saveSplitState();
      wrapBtn.classList.toggle("active", state.splitWrap);
      textarea.classList.toggle("wrap-on", state.splitWrap);
      textarea.classList.toggle("wrap-off", !state.splitWrap);
    });
  }

  if (copyEditorBtn && textarea) {
    copyEditorBtn.addEventListener("click", () => {
      if (!textarea.value) {
        toast("Editor is empty", "error");
        return;
      }
      copyText(textarea.value);
    });
  }

  if (pasteBtn && textarea) {
    pasteBtn.addEventListener("click", async () => {
      try {
        const text = await navigator.clipboard.readText();
        if (!text) {
          toast("Clipboard is empty", "error");
          return;
        }
        textarea.value = text;
        state.splitInput = text;
        state.splitCopiedSet.clear();
        saveSplitState();
        updateEditorStatus(appEl, textarea);
        refreshSplitOutput(appEl, state.splitTab === "messages");
        toast("Pasted!", "success");
      } catch {
        toast("Clipboard permission denied — paste directly in the editor", "error");
      }
    });
  }

  if (clearBtn && textarea) {
    clearBtn.addEventListener("click", () => {
      textarea.value = "";
      state.splitInput = "";
      state.splitCopiedSet.clear();
      saveSplitState();
      updateEditorStatus(appEl, textarea);
      refreshSplitOutput(appEl, state.splitTab === "messages");
    });
  }

  if (resetCopiedBtn) {
    resetCopiedBtn.addEventListener("click", () => {
      state.splitCopiedSet.clear();
      saveSplitState();
      refreshSplitOutput(appEl, state.splitTab === "messages");
    });
  }

  if (outputEl) {
    bindChunkButtons(appEl, outputEl);
  }
}
