import { state, render, renderModalOnly } from "../appShell.ts";
import { toast, copyText } from "../utils.ts";
import { apiReExtract, apiThreadPostExtractStream } from "../api.ts";
import type { FetchResult } from "../api.ts";

export async function runLocalExtraction(
  d: FetchResult,
  target?: { cardKey?: string | number; threadGidx?: number },
): Promise<void> {
  if (!d || !d.failedLinks || !d.failedLinks.length) return;

  // Resolve target cardKey or threadGidx if not explicitly passed
  let cardKey = target?.cardKey;
  let threadGidx = target?.threadGidx;

  if (cardKey === undefined && threadGidx === undefined) {
    for (const [key, val] of state.completedCards.entries()) {
      if (val === d || (val.title === d.title && val.sourceUrl === d.sourceUrl)) {
        cardKey = key;
        break;
      }
    }
    if (cardKey === undefined) {
      for (const [key, val] of state.completedThreadPosts.entries()) {
        if (val === d || (val.title === d.title && val.sourceUrl === d.sourceUrl)) {
          threadGidx = key;
          break;
        }
      }
    }
  }

  // Avoid duplicate concurrent local extractions for the same item
  if (cardKey !== undefined && state.fetchingCards.has(cardKey)) return;
  if (threadGidx !== undefined && state.fetchingThreadPosts.has(threadGidx)) return;

  const totalFailed = d.failedLinks.length;
  if (cardKey !== undefined) {
    state.fetchingCards.set(cardKey, { phase: "local", extracted: 0, total: totalFailed });
  } else if (threadGidx !== undefined) {
    state.fetchingThreadPosts.set(threadGidx, { phase: "local", extracted: 0, total: totalFailed });
  }
  render();

  try {
    toast(`⚡ Routing ${totalFailed} links via local extension in background…`);
    const resolved = await requestLocalExtensionExtraction(
      d.failedLinks,
      d.indexedFailedLinks,
      (done) => {
        if (cardKey !== undefined) {
          const info = state.fetchingCards.get(cardKey);
          if (info) info.extracted = done;
          const el = document.querySelector(`[data-card-progress="${cardKey}"]`);
          if (el) el.textContent = `${done}/${totalFailed}`;
        } else if (threadGidx !== undefined) {
          const info = state.fetchingThreadPosts.get(threadGidx);
          if (info) info.extracted = done;
          const el = document.querySelector(`[data-thread-progress="${threadGidx}"]`);
          if (el) el.textContent = `${done}/${totalFailed}`;
        }
      },
    );

    const recoveredCount =
      (resolved.resolvedIndexed && resolved.resolvedIndexed.length) ||
      Object.keys(resolved.resolvedLinks || {}).length;

    if (recoveredCount === 0) {
      throw new Error("Extension could not resolve any direct image links.");
    }

    const result = await apiReExtract(
      d.failedLinks,
      d.directUrls || [],
      d.title || "",
      d.sourceUrl || "",
      d.hashtag ? d.hashtag.replace("#", "").replace(/_/g, " ").trim() : "",
      d.indexedFailedLinks || undefined,
      d.indexedUrls || undefined,
      resolved.resolvedLinks,
      resolved.resolvedIndexed,
    );

    const updated: FetchResult = {
      ...result,
      title: result.title || d.title,
      sourceUrl: result.sourceUrl || d.sourceUrl,
    };

    if (cardKey !== undefined) {
      state.fetchingCards.delete(cardKey);
      state.completedCards.set(cardKey, updated);
    } else if (threadGidx !== undefined) {
      state.fetchingThreadPosts.delete(threadGidx);
      state.completedThreadPosts.set(threadGidx, updated);
    }

    if (state.modalData === d) {
      state.modalData = updated;
    }

    render();
    if ((result.newlyRecovered ?? 0) > 0) {
      toast(`Recovered ${result.newlyRecovered} images via Local IP! Now ${result.extracted}/${result.total}`, "success");
    } else {
      toast(`No additional images recovered (${result.extracted}/${result.total})`, "error");
    }
  } catch (err) {
    if (cardKey !== undefined) state.fetchingCards.delete(cardKey);
    if (threadGidx !== undefined) state.fetchingThreadPosts.delete(threadGidx);
    render();
    toast(`Local fallback: ${(err as Error).message}`, "error");
  }
}

export function bindModalEvents(appEl: HTMLElement): void {
  setupExtensionBridge();
  const overlay = appEl.querySelector("#modal-overlay");
  if (overlay) {
    overlay.addEventListener("click", (e) => {
      if (e.target === overlay) {
        state.modalData = null;
        renderModalOnly();
      }
    });
  }

  const dfOpenBtn = appEl.querySelector<HTMLElement>("#df-open");
  if (dfOpenBtn)
    dfOpenBtn.addEventListener("click", () =>
      window.open(dfOpenBtn.dataset.url, "_blank", "noopener"),
    );

  const cmdBlock = appEl.querySelector<HTMLElement>(".cmd-block");
  if (cmdBlock)
    cmdBlock.addEventListener("click", (e) => {
      if ((e.target as HTMLElement).closest(".cmd-source-link")) return;
      copyText((cmdBlock.dataset.copyCmd || "").replace(/\\n/g, "\n") + "\n");
    });

  const dfCopyPaste = appEl.querySelector("#df-copy-paste");
  if (dfCopyPaste && state.directFetchResult?.pasteUrl) {
    dfCopyPaste.addEventListener("click", () =>
      copyText(state.directFetchResult!.pasteUrl!),
    );
  }

  const dfCopySend = appEl.querySelector("#df-copy-send");
  if (dfCopySend && state.directFetchResult?.sendCommand) {
    dfCopySend.addEventListener("click", () => {
      const d = state.directFetchResult!;
      let cmd = d.sendCommand!;
      if (d.sourceUrl) cmd += `\n\n<a href="${d.sourceUrl}">Source</a>`;
      copyText(cmd + "\n");
    });
  }

  // Thread view pagination
  const threadPrevBtn = appEl.querySelector("#thread-prev-page");
  const threadNextBtn = appEl.querySelector("#thread-next-page");
  if (threadPrevBtn) {
    threadPrevBtn.addEventListener("click", () => {
      if (state.threadPage > 0) {
        state.threadPage--;
        render();
      }
    });
  }
  if (threadNextBtn) {
    threadNextBtn.addEventListener("click", () => {
      if (state.threadData && state.threadPage < state.threadData.pages.length - 1) {
        state.threadPage++;
        render();
      }
    });
  }

  // Thread view extract buttons
  appEl.querySelectorAll<HTMLElement>(".extract-post-btn").forEach((btn) => {
    btn.addEventListener("click", async (e) => {
      e.stopPropagation();
      const gidx = parseInt(btn.dataset.gidx || "0");
      if (state.fetchingThreadPosts.has(gidx)) return;

      const d = state.threadData;
      if (!d) return;
      let postTitle = `Post #${gidx + 1}`;
      let postId: string | undefined;
      let cur = 0;
      outer: for (const page of d.pages) {
        for (const p of page.posts) {
          if (cur === gidx) {
            postTitle = p.title || postTitle;
            postId = p.postId;
            break outer;
          }
          cur++;
        }
      }
      const postUrl = postId && d.url
        ? `${d.url.replace(/\/$/, "")}?p=${postId}&viewfull=1#post${postId}`
        : d.url;

      state.fetchingThreadPosts.set(gidx, { phase: "extracting", extracted: 0, total: 0 });
      render();

      try {
        const data = await apiThreadPostExtractStream(
          state.threadId!,
          gidx,
          (progress) => {
            const info = state.fetchingThreadPosts.get(gidx);
            if (!info) return;
            if (progress.type === "phase") {
              info.phase = progress.phase || info.phase;
              if (progress.total) info.total = progress.total;
              render();
            } else if (progress.type === "progress") {
              info.extracted = progress.extracted || 0;
              info.total = progress.total || 0;
              const el = document.querySelector(`[data-thread-progress="${gidx}"]`);
              if (el) el.textContent = `${progress.extracted}/${progress.total}`;
            }
          },
        );
        state.fetchingThreadPosts.delete(gidx);
        const result = { ...data, title: data.title || postTitle, sourceUrl: data.sourceUrl || postUrl };
        state.completedThreadPosts.set(gidx, result);
        render();
        toast(`${postTitle?.slice(0, 40)} — ${data.extracted || 0}/${data.total || 0}`, "success");
      } catch (err) {
        state.fetchingThreadPosts.delete(gidx);
        state.completedThreadPosts.set(gidx, { ok: false, error: (err as Error).message, title: postTitle, sourceUrl: postUrl });
        render();
        toast(`✗ ${postTitle?.slice(0, 40)} — failed`, "error");
      }
    });
  });

  // View completed thread post results
  appEl.querySelectorAll<HTMLElement>("[data-view-completed-post]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const gidx = parseInt(btn.dataset.viewCompletedPost || "0");
      const result = state.completedThreadPosts.get(gidx);
      if (result) {
        state.modalData = result;
        renderModalOnly();
      }
    });
  });

  const modalClose = appEl.querySelector("#modal-close");
  if (modalClose)
    modalClose.addEventListener("click", () => {
      state.modalData = null;
      renderModalOnly();
    });

  const modalCopyPaste = appEl.querySelector("#modal-copy-paste");
  if (modalCopyPaste)
    modalCopyPaste.addEventListener("click", () =>
      copyText(state.modalData?.pasteUrl || ""),
    );

  const modalCopySend = appEl.querySelector("#modal-copy-send");
  if (modalCopySend)
    modalCopySend.addEventListener("click", () => {
      const d = state.modalData;
      if (!d?.sendCommand) return;
      let cmd = d.sendCommand;
      if (d.sourceUrl) cmd += `\n\n<a href="${d.sourceUrl}">Source</a>`;
      copyText(cmd + "\n");
    });

  const modalOpen = appEl.querySelector<HTMLElement>("#modal-open");
  if (modalOpen)
    modalOpen.addEventListener("click", () =>
      window.open(modalOpen.dataset.url, "_blank", "noopener"),
    );

  // Re-extract Failed
  const reextractFailedBtn = appEl.querySelector<HTMLButtonElement>("#modal-reextract-failed");
  if (reextractFailedBtn)
    reextractFailedBtn.addEventListener("click", async () => {
      const d = state.modalData;
      if (!d || !d.failedLinks || !d.failedLinks.length) return;
      reextractFailedBtn.disabled = true;
      reextractFailedBtn.innerHTML = '<div class="spinner" style="width:12px;height:12px;border-width:1.5px"></div> Retrying…';
      try {
        const result = await apiReExtract(
          d.failedLinks,
          d.directUrls || [],
          d.title || "",
          d.sourceUrl || "",
          d.hashtag ? d.hashtag.replace("#", "").replace(/_/g, " ").trim() : "",
          d.indexedFailedLinks || undefined,
          d.indexedUrls || undefined,
        );
        state.modalData = { ...result, title: result.title || d.title, sourceUrl: result.sourceUrl || d.sourceUrl };
        for (const [key, val] of state.completedCards.entries()) {
          if (val === d || (val.title === d.title && val.sourceUrl === d.sourceUrl)) {
            state.completedCards.set(key, state.modalData);
            break;
          }
        }
        for (const [key, val] of state.completedThreadPosts.entries()) {
          if (val === d || (val.title === d.title && val.sourceUrl === d.sourceUrl)) {
            state.completedThreadPosts.set(key, state.modalData);
            break;
          }
        }
        render();
        if ((result.newlyRecovered ?? 0) > 0) {
          toast(`Recovered ${result.newlyRecovered} images! Now ${result.extracted}/${result.total}`, "success");
        } else {
          toast(`No additional images recovered (${result.extracted}/${result.total})`, "error");
        }
      } catch (err) {
        toast(`Re-extract failed: ${(err as Error).message}`, "error");
        reextractFailedBtn.disabled = false;
        reextractFailedBtn.innerHTML = "↻ Re-extract Failed";
      }
    });

  // Re-extract Local (via Local Browser Extension fallback)
  const reextractLocalBtn = appEl.querySelector<HTMLButtonElement>("#modal-reextract-local");
  if (reextractLocalBtn)
    reextractLocalBtn.addEventListener("click", () => {
      const d = state.modalData;
      if (!d || !d.failedLinks || !d.failedLinks.length) return;
      reextractLocalBtn.disabled = true;
      reextractLocalBtn.innerHTML = '<div class="spinner" style="width:12px;height:12px;border-width:1.5px"></div> Routing via Local IP…';
      runLocalExtraction(d);
    });

  // Re-extract All
  const reextractAllBtn = appEl.querySelector("#modal-reextract-all");
  if (reextractAllBtn)
    reextractAllBtn.addEventListener("click", () => {
      const d = state.modalData;
      if (!d) return;
      state.modalData = null;

      for (const [key, val] of state.completedCards.entries()) {
        if (val === d || (val.title === d.title && val.sourceUrl === d.sourceUrl)) {
          state.completedCards.delete(key);
          if (typeof key === "string" && key.startsWith("rss-")) {
            const parts = key.split("-");
            if (parts.length === 3) {
              render();
              requestAnimationFrame(() => {
                const newBtn = document.querySelector<HTMLElement>(`[data-rss-extract="${parts[1]}"][data-rss-extract-pi="${parts[2]}"]`);
                if (newBtn) newBtn.click();
              });
            } else {
              state.scrapedCards.delete(key);
              render();
              requestAnimationFrame(() => {
                const newBtn = document.querySelector<HTMLElement>(`[data-rss-fetch="${parts[1]}"]`);
                if (newBtn) newBtn.click();
              });
            }
          } else if (typeof key === "string" && key.includes("-")) {
            const [cardIdx, postIdx] = key.split("-").map(Number);
            render();
            requestAnimationFrame(() => {
              const newBtn = document.querySelector<HTMLElement>(`[data-card-idx="${cardIdx}"][data-post-idx="${postIdx}"]`);
              if (newBtn) newBtn.click();
            });
          } else {
            state.scrapedCards.delete(key);
            render();
            requestAnimationFrame(() => {
              const newBtn = document.querySelector<HTMLElement>(`[data-fetch-idx="${key}"]`);
              if (newBtn) newBtn.click();
            });
          }
          return;
        }
      }
      for (const [key, val] of state.completedThreadPosts.entries()) {
        if (val === d || (val.title === d.title && val.sourceUrl === d.sourceUrl)) {
          state.completedThreadPosts.delete(key);
          render();
          requestAnimationFrame(() => {
            const newBtn = document.querySelector<HTMLElement>(`[data-gidx="${key}"]`);
            if (newBtn) newBtn.click();
          });
          return;
        }
      }
      renderModalOnly();
      toast("Could not find the original extraction to retry", "error");
    });

  // Copy command lines on click
  appEl.querySelectorAll<HTMLElement>("[data-copy-cmd]").forEach((el) => {
    el.style.cursor = "pointer";
    el.title = "Click to copy";
    el.addEventListener("click", (e) => {
      if ((e.target as HTMLElement).closest(".cmd-source-link")) return;
      copyText((el.dataset.copyCmd || "").replace(/\\n/g, "\n") + "\n");
    });
  });
}

let extensionBridgeBound = false;

function setupExtensionBridge(): void {
  if (extensionBridgeBound) return;
  extensionBridgeBound = true;

  window.addEventListener("message", (e) => {
    if (!e.data || typeof e.data !== "object") return;

    if (e.data.type === "VIPER_PAGE_GET_FAILED_LINKS") {
      const d = state.modalData;
      window.postMessage(
        {
          type: "VIPER_PAGE_FAILED_LINKS_RESPONSE",
          id: e.data.id,
          hasModal: !!d,
          title: d?.title || "",
          failedCount: d?.failedLinks?.length || 0,
          failedLinks: d?.failedLinks || [],
          indexedFailedLinks: d?.indexedFailedLinks || [],
        },
        "*",
      );
    } else if (e.data.type === "VIPER_TRIGGER_LOCAL_REEXTRACT") {
      const localBtn = document.querySelector<HTMLButtonElement>("#modal-reextract-local");
      if (localBtn && !localBtn.disabled) {
        localBtn.click();
      }
    }
  });
}

function pingLocalExtension(timeoutMs = 1500): Promise<boolean> {
  return new Promise((resolve) => {
    let done = false;
    const timer = setTimeout(() => {
      if (!done) {
        done = true;
        window.removeEventListener("message", onPong);
        resolve(false);
      }
    }, timeoutMs);

    function onPong(e: MessageEvent) {
      if (e.data && e.data.type === "VIPER_EXT_PONG") {
        done = true;
        clearTimeout(timer);
        window.removeEventListener("message", onPong);
        resolve(true);
      }
    }

    window.addEventListener("message", onPong);
    window.postMessage({ type: "VIPER_EXT_PING" }, "*");
  });
}

function sendExtensionBatch(
  links: string[],
  indexedFailedLinks?: any[],
  timeoutMs = 45000,
): Promise<{
  resolvedIndexed: { index: number; link: string; directUrl: string }[];
  resolvedLinks: Record<string, string>;
}> {
  return new Promise((resolve, reject) => {
    const reqId = "req_" + Math.random().toString(36).slice(2, 10);
    let handled = false;

    const timeout = setTimeout(() => {
      if (!handled) {
        handled = true;
        window.removeEventListener("message", handler);
        reject(new Error("Extension batch timed out"));
      }
    }, timeoutMs);

    function handler(e: MessageEvent) {
      if (!e.data || e.data.type !== "VIPER_EXT_RESOLVE_RESPONSE" || e.data.id !== reqId) return;
      handled = true;
      clearTimeout(timeout);
      window.removeEventListener("message", handler);

      if (e.data.success) {
        resolve(e.data.data);
      } else {
        reject(new Error(e.data.error || "Extension failed to extract links"));
      }
    }

    window.addEventListener("message", handler);

    window.postMessage(
      {
        type: "VIPER_EXT_RESOLVE_REQUEST",
        id: reqId,
        links,
        indexedFailedLinks,
      },
      "*",
    );
  });
}

async function requestLocalExtensionExtraction(
  links: string[],
  indexedFailedLinks?: any[],
  onProgress?: (done: number, total: number) => void,
): Promise<{
  resolvedIndexed: { index: number; link: string; directUrl: string }[];
  resolvedLinks: Record<string, string>;
}> {
  const installed = await pingLocalExtension();
  if (!installed) {
    throw new Error(
      "Local extension not detected. Please load the unpacked extension from the ./extension folder in chrome://extensions.",
    );
  }

  const BATCH_SIZE = 12;
  const allResolvedIndexed: { index: number; link: string; directUrl: string }[] = [];
  const allResolvedLinks: Record<string, string> = {};
  let lastError: Error | null = null;

  const hasIndexed = !!(indexedFailedLinks && indexedFailedLinks.length > 0);
  const total = hasIndexed ? indexedFailedLinks!.length : links.length;
  let processed = 0;

  for (let i = 0; i < total; i += BATCH_SIZE) {
    const batchIndexed = hasIndexed ? indexedFailedLinks!.slice(i, i + BATCH_SIZE) : undefined;
    const batchLinks = hasIndexed ? batchIndexed!.map((x) => x.link) : links.slice(i, i + BATCH_SIZE);

    try {
      const data = await sendExtensionBatch(batchLinks, batchIndexed);
      if (data.resolvedIndexed) {
        for (const item of data.resolvedIndexed) {
          allResolvedIndexed.push(
            hasIndexed ? item : { ...item, index: i + item.index },
          );
        }
      }
      if (data.resolvedLinks) {
        Object.assign(allResolvedLinks, data.resolvedLinks);
      }
    } catch (err) {
      lastError = err as Error;
      console.warn("[LocalFallback] Batch failed:", lastError.message);
    }

    processed += batchLinks.length;
    onProgress?.(allResolvedIndexed.length || Object.keys(allResolvedLinks).length, total);
  }

  if (
    allResolvedIndexed.length === 0 &&
    Object.keys(allResolvedLinks).length === 0 &&
    lastError
  ) {
    throw lastError;
  }

  return {
    resolvedIndexed: allResolvedIndexed,
    resolvedLinks: allResolvedLinks,
  };
}
