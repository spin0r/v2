import dns from "node:dns";
dns.setDefaultResultOrder("ipv4first");
import "dotenv/config";
import http from "http";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
const __dirname = path.dirname(fileURLToPath(import.meta.url));
import { parseURL, sendJSON, handleHistory } from "./src/server/utils.js";
import { handleVgSearch, handleApsSearch } from "./src/server/routes/search.js";
import { handleVgScrape, handleVgFetch, handleApsFetch, handleDirectFetch, handleThreadExtract, handleReExtract } from "./src/server/routes/fetch.js";
import { handleRssFeed, handleRssXml } from "./src/server/routes/rss.js";
import { handleAiRename, handleConfig, handleHealth, handleSplit, handleStaticRoutes } from "./src/server/routes/misc.js";

const PORT = parseInt(process.env.PORT || process.env.WEB_API_PORT || "3001");

const server = http.createServer(async (req, res) => {
  if (req.method === "OPTIONS") {
    res.writeHead(204, { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "Content-Type", "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE" });
    return res.end();
  }

  const { pathname, params } = parseURL(req.url!);
  try {
    if (pathname === "/api/search/vg") return await handleVgSearch(params, res);
    if (pathname === "/api/search/aps") return await handleApsSearch(params, res);
    if (pathname === "/api/scrape/vg") return await handleVgScrape(params, res);
    if (pathname === "/api/fetch/vg") return await handleVgFetch(params, res);
    if (pathname === "/api/fetch/aps") return await handleApsFetch(params, res);
    if (pathname === "/api/fetch/url") return await handleDirectFetch(params, res);
    if (pathname === "/api/fetch/thread-post") return await handleThreadExtract(params, res);
    if (pathname === "/api/re-extract" && req.method === "POST") return await handleReExtract(req, res);
    if (pathname === "/api/ai-rename" && req.method === "POST") return await handleAiRename(req, res);
    if (pathname === "/api/split" && req.method === "POST") return await handleSplit(req, res);
    if (pathname === "/api/rss") return await handleRssFeed(params, res);
    if (pathname === "/api/rss.xml") return await handleRssXml(params, res);
    if (pathname === "/api/history") return handleHistory(params, res);
    if (pathname === "/api/config") return handleConfig(params, res);
    if (pathname === "/api/health" || pathname === "/health") return handleHealth(params, res);
    if (handleStaticRoutes(pathname, req, res)) return;
    sendJSON(res, 404, { error: "Not found" });
  } catch (err) {
    console.error("[API]", (err as Error).message);
    sendJSON(res, 500, { error: (err as Error).message });
  }
});

server.listen(PORT, () => console.log(`[Viper Web API] http://localhost:${PORT}`));
