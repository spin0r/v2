/**
 * Viper Local Extractor - Background Service Worker
 * Executes fetches from the client's residential IP network.
 */

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

// ---------------------------------------------------------------------------
// Anubis bypass (adapted from https://github.com/socram8888/anubypass)
// Spoofs the User-Agent and strips client hints for known Anubis-protected
// hosts via declarativeNetRequest dynamic rules, refreshed every 4 hours.
// ---------------------------------------------------------------------------

const ANUBIS_ALL_RESOURCE_TYPES = [
  "main_frame",
  "sub_frame",
  "stylesheet",
  "script",
  "image",
  "font",
  "object",
  "xmlhttprequest",
  "ping",
  "csp_report",
  "media",
  "websocket",
  "other",
];

const ANUBIS_SEC_CH_HEADERS = [
  "Sec-CH-UA",
  "Sec-CH-UA-Arch",
  "Sec-CH-UA-Bitness",
  "Sec-CH-UA-Form-Factors",
  "Sec-CH-UA-Full-Version",
  "Sec-CH-UA-Full-Version-List",
  "Sec-CH-UA-Mobile",
  "Sec-CH-UA-Model",
  "Sec-CH-UA-Platform",
  "Sec-CH-UA-Platform-Version",
  "Sec-CH-UA-WoW64",
];

const ANUBIS_ALARM_NAME = "anubis-update-rules-alarm";
const ANUBIS_HOSTS_URL =
  "https://raw.githubusercontent.com/socram8888/anubypass/refs/heads/master/hosts-v2.json";
const ANUBIS_STATUS_KEY = "anubisStatus";

function anubisRandomChoice(elements) {
  if (!elements.length) throw new Error("Empty list");
  return elements[(elements.length * Math.random()) | 0];
}

function buildFakeUA() {
  const versionedName = () => {
    const LETTERS = "abcdefghijklmnopqrstuvwxyz";
    let str = LETTERS[(Math.random() * LETTERS.length) | 0].toUpperCase();
    let lowerCount = (8 + 6 * Math.random()) | 0;
    while (lowerCount--) {
      str += LETTERS[(Math.random() * LETTERS.length) | 0];
    }
    // Remove "bot" just in case
    str = str.replace(/(bo)t/gi, (_, start) => `${start}x`);
    str += "/" + ((Math.random() * 100) | 0);
    if (Math.random() < 0.5) str += "." + ((Math.random() * 100) | 0);
    return str;
  };

  let partsCount = (3 + 3 * Math.random()) | 0;
  const parts = [];
  while (partsCount--) parts.push(versionedName());
  return `${versionedName()} (${parts.join("; ")})`;
}

function buildAnubisUARule(id, hosts, ua, priority = 1) {
  const requestHeaders = [
    { header: "User-Agent", operation: "set", value: ua },
    ...ANUBIS_SEC_CH_HEADERS.map((header) => ({ header, operation: "remove" })),
  ];
  return {
    id,
    priority,
    action: { type: "modifyHeaders", requestHeaders },
    condition: {
      resourceTypes: ANUBIS_ALL_RESOURCE_TYPES,
      requestDomains: hosts,
    },
  };
}

function validateHostsInfoFile(hostsInfo) {
  const isHost = (host) => typeof host === "string" && host.includes(".");
  return (
    hostsInfo &&
    typeof hostsInfo === "object" &&
    Array.isArray(hostsInfo.random) &&
    hostsInfo.random.every(isHost) &&
    Array.isArray(hostsInfo.snowflakes) &&
    hostsInfo.snowflakes.every(
      (snowflake) =>
        Array.isArray(snowflake.validUas) &&
        snowflake.validUas.length &&
        snowflake.validUas.every((ua) => typeof ua === "string") &&
        Array.isArray(snowflake.hosts) &&
        snowflake.hosts.every(isHost)
    )
  );
}

async function fetchAnubisHostsInfo() {
  const sources = [ANUBIS_HOSTS_URL, chrome.runtime.getURL("hosts-v2.json")];
  let lastError;
  for (const source of sources) {
    try {
      const response = await fetch(source, { cache: "no-store" });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const hostsInfo = await response.json();
      if (!validateHostsInfoFile(hostsInfo)) {
        throw new Error("Invalid hosts info file format");
      }
      return hostsInfo;
    } catch (err) {
      lastError = err;
      console.warn("[AnubisBypass] Failed to load", source, err);
    }
  }
  throw lastError || new Error("Failed to load Anubis hosts list");
}

async function updateAnubisRules() {
  try {
    const hostsInfo = await fetchAnubisHostsInfo();
    const oldRules = await chrome.declarativeNetRequest.getDynamicRules();

    let ruleId = 1;
    const newRules = [
      buildAnubisUARule(ruleId++, hostsInfo.random, buildFakeUA()),
    ];
    for (const snowflake of hostsInfo.snowflakes) {
      newRules.push(
        buildAnubisUARule(
          ruleId++,
          snowflake.hosts,
          anubisRandomChoice(snowflake.validUas)
        )
      );
    }

    await chrome.declarativeNetRequest.updateDynamicRules({
      removeRuleIds: oldRules.map((r) => r.id),
      addRules: newRules,
    });

    const hostCount =
      hostsInfo.random.length +
      hostsInfo.snowflakes.reduce((n, s) => n + s.hosts.length, 0);
    await chrome.storage.local.set({
      [ANUBIS_STATUS_KEY]: { updatedAt: Date.now(), hostCount, error: null },
    });
    console.info(`[AnubisBypass] Updated rules for ${hostCount} hosts`);
    return { ok: true, hostCount };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("[AnubisBypass] Failed to update rules:", err);
    try {
      const stored = await chrome.storage.local.get(ANUBIS_STATUS_KEY);
      await chrome.storage.local.set({
        [ANUBIS_STATUS_KEY]: {
          updatedAt: stored[ANUBIS_STATUS_KEY]?.updatedAt || 0,
          hostCount: stored[ANUBIS_STATUS_KEY]?.hostCount || 0,
          error: message,
        },
      });
    } catch {}
    return { ok: false, error: message };
  }
}

async function getAnubisStatus() {
  const [rules, stored] = await Promise.all([
    chrome.declarativeNetRequest.getDynamicRules(),
    chrome.storage.local.get(ANUBIS_STATUS_KEY),
  ]);
  const info = stored[ANUBIS_STATUS_KEY] || {};
  return {
    active: rules.length > 0,
    ruleCount: rules.length,
    hostCount: info.hostCount || 0,
    updatedAt: info.updatedAt || 0,
    error: info.error || null,
  };
}

async function setupAnubisRules() {
  const alarm = await chrome.alarms.get(ANUBIS_ALARM_NAME);
  if (!alarm) {
    await updateAnubisRules();
    await chrome.alarms.create(ANUBIS_ALARM_NAME, { periodInMinutes: 4 * 60 });
  }
}

function isAnubisChallenge(html) {
  if (typeof html !== "string") return false;
  return (
    html.includes("/.within.website/") ||
    html.includes("anubis_challenge") ||
    /<title>\s*Making sure you.{0,10}re not a bot/i.test(html)
  );
}

const anubisSessionHosts = new Set();
let anubisSessionUpdate = Promise.resolve();

function ensureAnubisSessionRule(hostname) {
  if (!hostname || anubisSessionHosts.has(hostname)) return Promise.resolve();
  if (!/^[a-z0-9.-]+$/i.test(hostname) || /^\d+\./.test(hostname)) {
    return Promise.resolve();
  }

  anubisSessionHosts.add(hostname);
  const task = anubisSessionUpdate
    .then(async () => {
      const existing = await chrome.declarativeNetRequest.getSessionRules();
      if (existing.some((r) => r.condition?.requestDomains?.includes(hostname))) {
        return;
      }
      const nextId = existing.reduce((max, r) => Math.max(max, r.id), 900000) + 1;
      await chrome.declarativeNetRequest.updateSessionRules({
        addRules: [buildAnubisUARule(nextId, [hostname], buildFakeUA(), 2)],
      });
    })
    .catch((err) => {
      anubisSessionHosts.delete(hostname);
      console.warn("[AnubisBypass] Failed to add session rule:", err);
    });
  anubisSessionUpdate = task;
  return task;
}

// Retries requests that hit an Anubis challenge with a randomized non-browser UA
async function fetchAnubisAware(url, init = {}) {
  const signal = init.signal || AbortSignal.timeout(12000);
  const reqInit = { ...init, signal };
  let response = await fetch(url, reqInit);
  const contentType = response.headers.get("content-type") || "";
  if (!contentType.toLowerCase().includes("text/html")) return response;

  let body = "";
  try {
    body = await response.clone().text();
  } catch {
    return response;
  }
  if (!isAnubisChallenge(body)) return response;

  // Header overrides on fetch may be ignored for User-Agent, so install a
  // high-priority session DNR rule for this host before retrying.
  try {
    await ensureAnubisSessionRule(new URL(url, self.location.href).hostname);
  } catch {}

  const headers = new Headers(init.headers || {});
  headers.set("User-Agent", buildFakeUA());
  for (const name of ANUBIS_SEC_CH_HEADERS) headers.delete(name);
  response = await fetch(url, { ...init, headers, signal: AbortSignal.timeout(12000) });
  return response;
}

function cleanThumb(src) {
  return src.replace(/(\.|_)(md|th|tn|thumbnail|preview)(\.|_)/gi, "$1$3");
}

function extractOgImage(html) {
  const ogMatch = html.match(
    /<meta[^>]+(?:property|name)=["']og:image["'][^>]+content=["']([^"']+)["']/i
  ) || html.match(
    /<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']og:image["']/i
  );
  return ogMatch ? ogMatch[1] : null;
}

async function extractViprIm(url) {
  const headers = {
    "User-Agent": UA,
    Referer: "https://vipr.im/",
    Accept:
      "text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8",
    "Accept-Language": "en-US,en;q=0.5",
  };

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetchAnubisAware(url, { headers });
      if (!res.ok) {
        const retryable = res.status === 408 || res.status === 429 || res.status >= 500;
        if (retryable && attempt === 0) {
          await new Promise((r) => setTimeout(r, 600 + Math.random() * 400));
          continue;
        }
        return null;
      }
      const html = await res.text();

      // 1. Check img.pic
      let match =
        html.match(/<img[^>]+class=["'][^"']*pic[^"']*["'][^>]+src=["']([^"']+)["']/i) ||
        html.match(/<img[^>]+src=["']([^"']+)["'][^>]+class=["'][^"']*pic/i);
      if (match && match[1]) return match[1];

      // 2. Scan all img tags for full-size vipr.im image files (skip /th/ thumbnails)
      const imgMatches = [...html.matchAll(/<img[^>]+src=["']([^"']+)["']/gi)];
      for (const m of imgMatches) {
        const src = m[1];
        if (
          src &&
          src.includes("vipr.im") &&
          !src.includes("/th/") &&
          /\.(jpg|jpeg|png|gif|webp)(\?|$|\/)/i.test(src)
        ) {
          return src;
        }
      }

      // 3. Fallback to OpenGraph
      return extractOgImage(html);
    } catch (err) {
      if (attempt === 0) {
        await new Promise((r) => setTimeout(r, 600 + Math.random() * 400));
        continue;
      }
      console.error("[Viper Extension] Error extracting vipr.im:", err);
      return null;
    }
  }
  return null;
}

async function extractPostimg(url) {
  try {
    const res = await fetchAnubisAware(url, { headers: { "User-Agent": UA } });
    if (!res.ok) return null;
    const html = await res.text();
    const match =
      html.match(/<img[^>]+(?:id|class)=["'][^"']*main-image[^"']*["'][^>]+src=["']([^"']+)["']/i) ||
      html.match(/<img[^>]+src=["']([^"']+)["'][^>]+(?:id|class)=["'][^"']*main-image/i);
    if (match && match[1]) return match[1];
    return extractOgImage(html);
  } catch {
    return null;
  }
}

async function extractImgbox(url) {
  try {
    if (/\.(jpg|jpeg|png|gif|webp)$/i.test(url)) return url;
    const res = await fetchAnubisAware(url, { headers: { "User-Agent": UA } });
    if (!res.ok) return null;
    const html = await res.text();
    const match =
      html.match(/<img[^>]+id=["']img["'][^>]+src=["']([^"']+)["']/i) ||
      html.match(/<img[^>]+src=["']([^"']+)["'][^>]+id=["']img["']/i);
    if (match && match[1]) return match[1];
    return extractOgImage(html);
  } catch {
    return null;
  }
}

async function extractPixhost(url) {
  try {
    const res = await fetchAnubisAware(url, { headers: { "User-Agent": UA } });
    if (!res.ok) return null;
    const html = await res.text();

    const imgMatch =
      html.match(/<img[^>]+(?:id=["'](?:image|show_image)["']|class=["'][^"']*image-center)[^>]+src=["']([^"']+)["']/i) ||
      html.match(/<img[^>]+src=["']([^"']+)["'][^>]+(?:id=["'](?:image|show_image)["']|class=["'][^"']*image-center)/i);

    if (imgMatch && imgMatch[1]) {
      let src = imgMatch[1];
      if (src.includes("/thumbs/")) {
        src = src.replace("//t", "//img").replace("/thumbs/", "/images/");
      }
      return src;
    }

    if (html.includes("pswp_items")) {
      const urls = [...html.matchAll(/https?:\/\/[^\s"']+\.(?:jpg|jpeg|png|webp)/gi)].map((m) => m[0]);
      const nonThumb = urls.filter((u) => !/\/thumbs\/|\/show\//.test(u));
      const urlFilename = url.split("/").pop()?.replace(/\.\w+$/, "") || "";
      if (urlFilename) {
        const found = nonThumb.find((u) => u.includes(urlFilename));
        if (found) return found;
      }
      if (nonThumb.length === 1) return nonThumb[0];
    }

    return extractOgImage(html);
  } catch {
    return null;
  }
}

async function extractGeneric(url) {
  try {
    if (/\.(jpg|jpeg|png|gif|webp)$/i.test(url)) return url;
    const res = await fetchAnubisAware(url, { headers: { "User-Agent": UA } });
    if (!res.ok) return null;
    const html = await res.text();
    return extractOgImage(html);
  } catch {
    return null;
  }
}

async function extractDirectUrl(url) {
  if (!url) return null;
  const lower = url.toLowerCase();
  if (lower.includes("vipr.im")) return extractViprIm(url);
  if (lower.includes("postimg.cc") || lower.includes("postimg.org")) return extractPostimg(url);
  if (lower.includes("imgbox.com")) return extractImgbox(url);
  if (lower.includes("pixhost.cc")) return extractPixhost(url);
  return extractGeneric(url);
}

// Concurrency pool helper
async function pool(items, concurrency, fn) {
  const results = [];
  const executing = new Set();
  for (const item of items) {
    const p = Promise.resolve().then(() => fn(item));
    results.push(p);
    executing.add(p);
    const clean = () => executing.delete(p);
    p.then(clean).catch(clean);
    if (executing.size >= concurrency) {
      await Promise.race(executing);
    }
  }
  return Promise.all(results);
}

// Listen for messages from content.js or popup.js
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.action === "anubis_status") {
    getAnubisStatus()
      .then(sendResponse)
      .catch((err) => sendResponse({ active: false, error: err.message }));
    return true;
  }

  if (message.action === "anubis_refresh") {
    updateAnubisRules()
      .then(() => getAnubisStatus())
      .then(sendResponse)
      .catch((err) => sendResponse({ active: false, error: err.message }));
    return true;
  }

  if (message.action === "resolve_urls") {
    (async () => {
      try {
        const links = message.links || [];
        const indexedFailedLinks = message.indexedFailedLinks || [];
        const resolvedLinks = {};
        const resolvedIndexed = [];

        if (indexedFailedLinks && indexedFailedLinks.length > 0) {
          await pool(indexedFailedLinks, 4, async (item) => {
            const direct = await extractDirectUrl(item.link);
            if (direct) {
              resolvedIndexed.push({
                index: item.index,
                link: item.link,
                directUrl: direct,
              });
              resolvedLinks[item.link] = direct;
            }
          });
        } else {
          await pool(links, 4, async (link, idx) => {
            const direct = await extractDirectUrl(link);
            if (direct) {
              resolvedIndexed.push({
                index: idx,
                link,
                directUrl: direct,
              });
              resolvedLinks[link] = direct;
            }
          });
        }

        sendResponse({
          success: true,
          resolvedLinks,
          resolvedIndexed,
          recoveredCount: resolvedIndexed.length,
        });
      } catch (err) {
        sendResponse({ success: false, error: err.message });
      }
    })();
    return true; // Keep message port open for async response
  }

  if (message.action === "extract_single") {
    (async () => {
      try {
        const direct = await extractDirectUrl(message.url);
        sendResponse({ success: true, directUrl: direct });
      } catch (err) {
        sendResponse({ success: false, error: err.message });
      }
    })();
    return true;
  }
});


// Configure Anubis rule updates on install, update, startup and alarm
chrome.runtime.onStartup.addListener(setupAnubisRules);
chrome.runtime.onInstalled.addListener(setupAnubisRules);
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ANUBIS_ALARM_NAME) updateAnubisRules();
});
