import { setTimeout as delay } from 'node:timers/promises';
import pLimit from 'p-limit';

const worker = { limit: pLimit(5), pausedUntil: 0 };
const vipr = { limit: pLimit(2), pausedUntil: 0 };
const MAX_COOLDOWN_MS = 10000;

function retryAfterMs(value: string | null): number {
  if (!value) return 0;
  if (/^\d+$/.test(value)) return Number(value) * 1000;
  return Math.max(0, Date.parse(value) - Date.now()) || 0;
}

export class WorkerImageExtractor {
  private readonly endpoint: URL;

  constructor(private readonly timeoutMs = 10000) {
    const endpoint = process.env.EXTRACTOR_API_URL?.trim();
    if (!endpoint) throw new Error('EXTRACTOR_API_URL is required for image extraction');

    this.endpoint = new URL(endpoint);
    if (!['http:', 'https:'].includes(this.endpoint.protocol)) {
      throw new Error('EXTRACTOR_API_URL must be an HTTP or HTTPS URL');
    }
  }

  async extractDirectUrl(link: string): Promise<string | null> {
    if (!URL.canParse(link)) return null;
    const { hostname, protocol } = new URL(link);
    if (protocol !== 'http:' && protocol !== 'https:') return null;
    const isVipr = hostname === 'vipr.im' || hostname.endsWith('.vipr.im');
    const requestUrl = new URL(this.endpoint);
    requestUrl.searchParams.set('url', link);

    const run = () => worker.limit(() => this.request(requestUrl, link, isVipr));
    const attempt = () => isVipr ? vipr.limit(run) : run();
    const first = await attempt();
    if (first !== 'retry') return first;

    await delay(750 + Math.random() * 250);
    const second = await attempt();
    return second === 'retry' ? null : second;
  }

  private async request(requestUrl: URL, link: string, isVipr: boolean): Promise<string | null | 'retry'> {
    let pausedUntil = Math.max(worker.pausedUntil, isVipr ? vipr.pausedUntil : 0);
    while (pausedUntil > Date.now()) {
      if (pausedUntil - Date.now() > MAX_COOLDOWN_MS) return null;
      await delay(pausedUntil - Date.now());
      pausedUntil = Math.max(worker.pausedUntil, isVipr ? vipr.pausedUntil : 0);
    }

    try {
      const response = await fetch(requestUrl, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (!response.ok) {
        const upstreamStatus = response.headers.get('X-Extractor-Upstream-Status');
        const retryable = response.status === 408 || response.status === 429 || response.status >= 500;
        if (retryable) {
          const cooldown = isVipr && upstreamStatus ? vipr : worker;
          const wait = retryAfterMs(response.headers.get('Retry-After')) || (response.status === 429 ? 1000 : 0);
          cooldown.pausedUntil = Math.max(cooldown.pausedUntil, Date.now() + wait);
        }
        await response.body?.cancel().catch(() => {});
        // Older Workers also return 404 for upstream failures and parser misses.
        return retryable || (response.status === 404 && !upstreamStatus) ? 'retry' : null;
      }

      const result = (await response.json()) as { success?: boolean; url?: unknown } | null;
      if (result?.success !== true || typeof result.url !== 'string' || !result.url.trim()) {
        return null;
      }

      const imageUrl = new URL(result.url, link);
      return ['http:', 'https:'].includes(imageUrl.protocol) ? imageUrl.href : null;
    } catch (error) {
      if (error instanceof TypeError || (error instanceof Error && error.name === 'TimeoutError')) return 'retry';
      return null;
    }
  }
}
