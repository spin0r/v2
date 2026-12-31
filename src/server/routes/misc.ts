import axios from "axios";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import type { IncomingMessage, ServerResponse } from "http";
import { sendJSON, readBody } from "../utils.js";
import { splitTelegramCommands } from "../../core/splitter.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export async function handleAiRename(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const body = await readBody(req);
  let parsed: { text?: string };
  try { parsed = JSON.parse(body); }
  catch { return sendJSON(res, 400, { error: "Invalid JSON" }); }

  const text = (parsed.text || "").trim();
  if (!text) return sendJSON(res, 400, { error: 'Missing "text" field' });

  try {
    const base = process.env.FMT_BASE_URL || "https://fmt.helvetican.xyz";
    const response = await axios.post(
      `${base}/api/ai-rename`,
      { text },
      { headers: { "Content-Type": "application/json" }, timeout: 30000 },
    );
    return sendJSON(res, 200, response.data);
  } catch (e) {
    const status = (e as { response?: { status?: number } }).response?.status || 500;
    const errMsg = (e as { response?: { data?: { error?: string } } }).response?.data?.error || (e as Error).message;
    return sendJSON(res, status, { error: errMsg });
  }
}

export function handleConfig(_params: URLSearchParams, res: ServerResponse): void {
  sendJSON(res, 200, { fmtBaseUrl: process.env.FMT_BASE_URL || "" });
}

export function handleHealth(_params: URLSearchParams, res: ServerResponse): void {
  const uptime = process.uptime();
  const d = Math.floor(uptime / 86400), h = Math.floor((uptime % 86400) / 3600), m = Math.floor((uptime % 3600) / 60), s = (uptime % 60).toFixed(3);
  sendJSON(res, 200, { ok: true, status: "healthy", service: "running", uptime: `${d} days ${h} hours ${m} min ${s} s` });
}

export async function handleSplit(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const body = await readBody(req);
  let parsed: { text?: string; limit?: number };
  try {
    parsed = JSON.parse(body);
  } catch {
    return sendJSON(res, 400, { error: "Invalid JSON" });
  }

  const text = typeof parsed.text === "string" ? parsed.text : "";
  if (!text.trim()) return sendJSON(res, 400, { error: 'Missing "text" field' });

  const limit = typeof parsed.limit === "number" ? parsed.limit : 4096;
  const result = splitTelegramCommands(text, limit);
  return sendJSON(res, 200, { ok: true, ...result });
}

export function handleStaticRoutes(pathname: string, _req: IncomingMessage, res: ServerResponse): boolean {
  const rootDir = path.join(__dirname, "..", "..", "..");

  if (/\.(svg|png|ico|webp|jpg|js)$/.test(pathname)) {
    // Try rootDir/public/<pathname> first, then rootDir/<pathname>
    const f = fs.existsSync(path.join(rootDir, "public", pathname))
      ? path.join(rootDir, "public", pathname)
      : path.join(rootDir, pathname);
    if (fs.existsSync(f)) {
      const ext = path.extname(f);
      const mime: Record<string, string> = { ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon", ".webp": "image/webp", ".jpg": "image/jpeg", ".js": "text/javascript" };
      res.writeHead(200, { "Content-Type": mime[ext] || "application/octet-stream" });
      fs.createReadStream(f).pipe(res);
      return true;
    }
  }

  const staticMap: [string | RegExp, string][] = [
    ["/docs", path.join(rootDir, "docs", "home", "index.html")],
    ["/docs/", path.join(rootDir, "docs", "home", "index.html")],
  ];
  for (const [pat, file] of staticMap) {
    if (pathname === pat && fs.existsSync(file)) {
      res.writeHead(200, { "Content-Type": "text/html" });
      fs.createReadStream(file).pipe(res);
      return true;
    }
  }

  const mimeTypes: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg" };

  for (const prefix of ["/docs/"]) {
    if (pathname.startsWith(prefix) || pathname === prefix.replace("/", "")) {
      let filePath = path.join(rootDir, pathname);
      if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile())
        filePath = path.join(rootDir, pathname.replace(/\/$/, ""), "index.html");
      if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
        res.writeHead(200, { "Content-Type": mimeTypes[path.extname(filePath)] || "application/octet-stream" });
        fs.createReadStream(filePath).pipe(res);
        return true;
      }
    }
  }

  if (!pathname.startsWith("/api")) {
    let filePath = path.join(rootDir, "dist", pathname === "/" ? "index.html" : pathname);
    if (!fs.existsSync(filePath)) filePath = path.join(rootDir, "dist", "index.html");
    if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
      res.writeHead(200, { "Content-Type": mimeTypes[path.extname(filePath)] || "application/octet-stream" });
      fs.createReadStream(filePath).pipe(res);
      return true;
    }
  }
  return false;
}
