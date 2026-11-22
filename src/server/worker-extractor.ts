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
    const requestUrl = new URL(this.endpoint);
    requestUrl.searchParams.set('url', link);

    try {
      const response = await fetch(requestUrl, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (!response.ok) return null;

      const result = (await response.json()) as { success?: boolean; url?: unknown } | null;
      if (result?.success !== true || typeof result.url !== 'string' || !result.url.trim()) {
        return null;
      }

      const imageUrl = new URL(result.url, link);
      return ['http:', 'https:'].includes(imageUrl.protocol) ? imageUrl.href : null;
    } catch {
      return null;
    }
  }
}
