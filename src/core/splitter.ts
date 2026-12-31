export interface SplitChunk {
  index: number;
  text: string;
  length: number;
  itemsCount: number;
}

export interface SplitResult {
  chunks: SplitChunk[];
  totalChars: number;
  totalBlocks: number;
  limit: number;
}

const SEND_CMD_RE = /^\/s(?:\s|$)/;
const DL_CMD_RE = /^\/d(?:\s|$)/;

/**
 * Group pasted text into atomic command blocks so we always split
 * right before `/s` or standalone `/d` boundaries rather than mid-item.
 */
function parseCommandBlocks(normalizedText: string): string[] {
  const lines = normalizedText.split("\n");
  const rawBlocks: string[][] = [];
  let current: string[] = [];
  let currentHasSend = false;
  let currentHasDl = false;

  const flush = () => {
    // Trim leading/trailing empty lines from each block to avoid wasted chars
    while (current.length > 0 && current[0].trim() === "") current.shift();
    while (current.length > 0 && current[current.length - 1].trim() === "") current.pop();
    if (current.length > 0) {
      rawBlocks.push(current);
    }
    current = [];
    currentHasSend = false;
    currentHasDl = false;
  };

  for (const line of lines) {
    const trimmed = line.trimStart();

    if (SEND_CMD_RE.test(trimmed)) {
      flush();
      current.push(line);
      currentHasSend = true;
      continue;
    }

    if (DL_CMD_RE.test(trimmed)) {
      if (current.length > 0 && currentHasSend && !currentHasDl) {
        // Pair this /d with the preceding /s block
        current.push(line);
        currentHasDl = true;
      } else {
        // Standalone /d or consecutive /d starts a new block
        flush();
        current.push(line);
        currentHasDl = true;
      }
      continue;
    }

    // Any non-empty line after a completed /s + /d pair starts a new block
    if (currentHasDl && trimmed !== "") {
      flush();
    }

    current.push(line);
  }

  flush();
  return rawBlocks.map((b) => b.join("\n"));
}

/**
 * Fallback splitter when a single block itself exceeds `limit`.
 * Splits on line boundaries first, then whitespace, then hard-slices.
 */
function splitOversizedBlock(block: string, limit: number): string[] {
  const parts: string[] = [];
  const lines = block.split("\n");
  let buf = "";

  const pushBuf = () => {
    if (buf.length > 0) {
      parts.push(buf);
      buf = "";
    }
  };

  for (const line of lines) {
    if (line.length > limit) {
      pushBuf();
      let remaining = line;
      while (remaining.length > limit) {
        let cut = remaining.lastIndexOf(" ", limit);
        if (cut <= 0) cut = limit;
        parts.push(remaining.slice(0, cut).trimEnd());
        remaining = remaining.slice(cut).trimStart();
      }
      if (remaining.length > 0) buf = remaining;
      continue;
    }

    const candidate = buf ? `${buf}\n${line}` : line;
    if (candidate.length <= limit) {
      buf = candidate;
    } else {
      pushBuf();
      buf = line;
    }
  }

  pushBuf();
  return parts;
}

/**
 * Smartly split `/s` and `/d` command lists into chunks that stay within
 * Telegram's 4096-character message limit, breaking right before `/s` or `/d`.
 */
export function splitTelegramCommands(text: string, limit = 4096): SplitResult {
  const safeLimit = Number.isFinite(limit) && limit >= 64 ? Math.floor(limit) : 4096;
  const normalized = (text || "").replace(/\r\n/g, "\n").trim();

  if (!normalized) {
    return { chunks: [], totalChars: 0, totalBlocks: 0, limit: safeLimit };
  }

  const blocks = parseCommandBlocks(normalized);
  const chunks: SplitChunk[] = [];
  let currentText = "";
  let currentItems = 0;

  const pushChunk = () => {
    if (currentText.length > 0) {
      chunks.push({
        index: chunks.length + 1,
        text: currentText,
        length: currentText.length,
        itemsCount: currentItems,
      });
      currentText = "";
      currentItems = 0;
    }
  };

  for (const block of blocks) {
    if (block.length > safeLimit) {
      pushChunk();
      const subParts = splitOversizedBlock(block, safeLimit);
      for (const part of subParts) {
        chunks.push({
          index: chunks.length + 1,
          text: part,
          length: part.length,
          itemsCount: 1,
        });
      }
      continue;
    }

    const candidate = currentText ? `${currentText}\n${block}` : block;
    if (candidate.length <= safeLimit) {
      currentText = candidate;
      currentItems += 1;
    } else {
      pushChunk();
      currentText = block;
      currentItems = 1;
    }
  }

  pushChunk();

  return {
    chunks,
    totalChars: normalized.length,
    totalBlocks: blocks.length,
    limit: safeLimit,
  };
}
